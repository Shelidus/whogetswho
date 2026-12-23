import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PgDialect, getTableConfig } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import { createDrizzleInviteDeliveryStore } from '@/lib/invitations/delivery-drizzle-store';
import {
  groups,
  inviteDeliveries,
  inviteDeliveryStatusEnum,
  participants,
} from '@/lib/db/schema';
import type { MailProviderName } from '@/lib/mail/provider';

const OWNER_ID = '10000000-0000-4000-8000-000000000001';
const GROUP_ID = '20000000-0000-4000-8000-000000000001';
const P1 = '30000000-0000-4000-8000-000000000001';
const TOKEN_HASH = 'b'.repeat(64);
const dialect = new PgDialect();

interface RecordRow {
  [key: string]: unknown;
}

function createFakeDb(options: {
  groupRows?: RecordRow[];
  participantRows?: RecordRow[];
  updatedRows?: RecordRow[];
}) {
  const selects: Array<{
    table: unknown;
    condition: unknown;
    lock: unknown;
    selection: unknown;
  }> = [];
  const updates: Array<{ table: unknown; values: RecordRow; condition: unknown }> = [];
  const inserts: Array<{ table: unknown; values: RecordRow }> = [];
  let transactionCount = 0;

  const db = {
    async transaction<T>(callback: (tx: unknown) => Promise<T>): Promise<T> {
      transactionCount += 1;
      const tx = {
        select(selection?: unknown) {
          let table: unknown;
          let condition: unknown;
          let lock: unknown;
          const chain = {
            from(nextTable: unknown) {
              table = nextTable;
              return chain;
            },
            where(nextCondition: unknown) {
              condition = nextCondition;
              return chain;
            },
            limit() {
              return chain;
            },
            for(lockValue: unknown) {
              lock = lockValue;
              return chain;
            },
            then(
              onFulfilled: (value: unknown) => unknown,
              onRejected?: (reason: unknown) => unknown,
            ) {
              selects.push({ table, condition, lock, selection });
              const source =
                table === groups
                  ? (options.groupRows ?? [])
                  : table === participants
                    ? (options.participantRows ?? [])
                    : [];
              const projected = source.map((row) => {
                if (!selection || typeof selection !== 'object') return { ...row };
                const out: RecordRow = {};
                for (const key of Object.keys(selection as Record<string, unknown>)) {
                  out[key] = row[key];
                }
                return out;
              });
              return Promise.resolve(projected).then(onFulfilled, onRejected);
            },
          };
          return chain;
        },
        update(table: unknown) {
          return {
            set(values: RecordRow) {
              return {
                where(condition: unknown) {
                  updates.push({ table, values: { ...values }, condition });
                  return {
                    async returning() {
                      return options.updatedRows ?? options.participantRows ?? [];
                    },
                  };
                },
              };
            },
          };
        },
      };
      return callback(tx);
    },
    insert(table: unknown) {
      return {
        async values(values: RecordRow) {
          inserts.push({ table, values: { ...values } });
        },
      };
    },
  };

  return {
    db: db as unknown as Parameters<typeof createDrizzleInviteDeliveryStore>[0],
    selects,
    updates,
    inserts,
    getTransactionCount: () => transactionCount,
  };
}

const GROUP_ROW = {
  id: GROUP_ID,
  status: 'open',
  type: 'draw',
  title: 'Office Secret Santa',
  occasion: 'Secret Santa',
  eventDate: '2026-12-25',
};

const PARTICIPANT_ROW = {
  id: P1,
  name: 'Sam',
  email: '  sam@example.com  ',
};

describe('Drizzle invite delivery store rotation', () => {
  it('locks the owned group row, checks preconditions, and updates only the token hash', async () => {
    const fake = createFakeDb({
      groupRows: [GROUP_ROW],
      participantRows: [PARTICIPANT_ROW],
      updatedRows: [{ id: P1 }],
    });
    const store = createDrizzleInviteDeliveryStore(fake.db);

    const result = await store.rotateTokenForDelivery(
      GROUP_ID.toUpperCase(),
      OWNER_ID,
      P1.toUpperCase(),
      TOKEN_HASH,
    );

    expect(result).toEqual({
      status: 'ready',
      target: {
        groupId: GROUP_ID,
        groupTitle: 'Office Secret Santa',
        groupOccasion: 'Secret Santa',
        groupEventDate: '2026-12-25',
        groupType: 'draw',
        groupStatus: 'open',
        participantId: P1,
        participantName: 'Sam',
        participantEmail: 'sam@example.com',
      },
    });
    expect(fake.getTransactionCount()).toBe(1);
    expect(fake.selects).toHaveLength(2);
    expect(fake.selects[0]?.table).toBe(groups);
    expect(fake.selects[0]?.lock).toBe('update');
    expect(fake.selects[1]?.table).toBe(participants);
    expect(fake.selects[1]?.lock).toBeUndefined();

    const groupSql = dialect.sqlToQuery(fake.selects[0]!.condition as SQL);
    expect(groupSql.params).toEqual([GROUP_ID, OWNER_ID]);
    const participantSql = dialect.sqlToQuery(fake.selects[1]!.condition as SQL);
    expect(participantSql.params).toEqual([GROUP_ID, P1]);

    expect(fake.updates).toHaveLength(1);
    expect(fake.updates[0]?.table).toBe(participants);
    expect(fake.updates[0]?.values).toEqual({ inviteTokenHash: TOKEN_HASH });
    const updateSql = dialect.sqlToQuery(fake.updates[0]!.condition as SQL);
    expect(updateSql.params).toEqual([GROUP_ID, P1]);
    expect(fake.selects.every((entry) => entry.table !== undefined)).toBe(true);
  });

  it('returns precondition outcomes without updating when ownership/editability/email fail', async () => {
    const missingGroup = createFakeDb({ groupRows: [] });
    await expect(
      createDrizzleInviteDeliveryStore(missingGroup.db).rotateTokenForDelivery(
        GROUP_ID,
        OWNER_ID,
        P1,
        TOKEN_HASH,
      ),
    ).resolves.toEqual({ status: 'group_not_found' });
    expect(missingGroup.selects).toHaveLength(1);
    expect(missingGroup.updates).toHaveLength(0);

    const archived = createFakeDb({ groupRows: [{ ...GROUP_ROW, status: 'archived' }] });
    await expect(
      createDrizzleInviteDeliveryStore(archived.db).rotateTokenForDelivery(
        GROUP_ID,
        OWNER_ID,
        P1,
        TOKEN_HASH,
      ),
    ).resolves.toEqual({ status: 'group_not_editable' });
    expect(archived.selects).toHaveLength(1);
    expect(archived.updates).toHaveLength(0);

    const missingParticipant = createFakeDb({ groupRows: [GROUP_ROW], participantRows: [] });
    await expect(
      createDrizzleInviteDeliveryStore(missingParticipant.db).rotateTokenForDelivery(
        GROUP_ID,
        OWNER_ID,
        P1,
        TOKEN_HASH,
      ),
    ).resolves.toEqual({ status: 'participant_not_found' });
    expect(missingParticipant.updates).toHaveLength(0);

    for (const email of [null, '', '   ']) {
      const noEmail = createFakeDb({
        groupRows: [GROUP_ROW],
        participantRows: [{ ...PARTICIPANT_ROW, email }],
      });
      await expect(
        createDrizzleInviteDeliveryStore(noEmail.db).rotateTokenForDelivery(
          GROUP_ID,
          OWNER_ID,
          P1,
          TOKEN_HASH,
        ),
      ).resolves.toEqual({ status: 'participant_no_email' });
      expect(noEmail.updates).toHaveLength(0);
    }
  });

  it('returns participant_not_found if the conditional update matched no row', async () => {
    const fake = createFakeDb({
      groupRows: [GROUP_ROW],
      participantRows: [PARTICIPANT_ROW],
      updatedRows: [],
    });
    await expect(
      createDrizzleInviteDeliveryStore(fake.db).rotateTokenForDelivery(
        GROUP_ID,
        OWNER_ID,
        P1,
        TOKEN_HASH,
      ),
    ).resolves.toEqual({ status: 'participant_not_found' });
  });
});

describe('Drizzle invite delivery metadata records', () => {
  it('inserts metadata-only fields and bounds provider identifiers', async () => {
    const fake = createFakeDb({});
    const store = createDrizzleInviteDeliveryStore(fake.db);
    await store.recordDelivery({
      groupId: GROUP_ID,
      participantId: P1,
      status: 'sent',
      provider: 'p'.repeat(100) as MailProviderName,
      providerMessageId: 'm'.repeat(300),
      errorCode: 'e'.repeat(100),
    });

    expect(fake.inserts).toHaveLength(1);
    expect(fake.inserts[0]?.table).toBe(inviteDeliveries);
    const values = fake.inserts[0]!.values;
    expect(Object.keys(values).sort()).toEqual([
      'errorCode',
      'groupId',
      'participantId',
      'provider',
      'providerMessageId',
      'status',
    ]);
    expect(values).toEqual({
      groupId: GROUP_ID,
      participantId: P1,
      status: 'sent',
      provider: 'p'.repeat(32),
      providerMessageId: 'm'.repeat(200),
      errorCode: 'e'.repeat(64),
    });
    const serialized = JSON.stringify(values);
    expect(serialized).not.toContain('@');
    expect(serialized).not.toContain('/i#');
    expect(serialized).not.toContain('subject');
    expect(serialized).not.toContain('html');
  });
});

describe('invite_deliveries schema and migration contract', () => {
  it('defines metadata-only columns, statuses, indexes, and same-group composite FKs', () => {
    const config = getTableConfig(inviteDeliveries);
    expect(config.columns.map((column) => column.name)).toEqual([
      'id',
      'group_id',
      'participant_id',
      'status',
      'provider',
      'provider_message_id',
      'error_code',
      'created_at',
    ]);
    expect(inviteDeliveryStatusEnum.enumValues).toEqual(['sent', 'failed']);

    const groupFk = config.foreignKeys.find(
      (candidate) => candidate.getName() === 'invite_deliveries_group_id_groups_id_fk',
    );
    expect(groupFk).toBeDefined();
    const groupRef = groupFk!.reference();
    expect(groupRef.columns.map((column) => column.name)).toEqual(['group_id']);
    expect(groupRef.foreignColumns.map((column) => column.name)).toEqual(['id']);

    const participantFk = config.foreignKeys.find(
      (candidate) => candidate.getName() === 'invite_deliveries_participant_same_group_fk',
    );
    expect(participantFk).toBeDefined();
    const participantRef = participantFk!.reference();
    expect(participantRef.columns.map((column) => column.name)).toEqual([
      'group_id',
      'participant_id',
    ]);
    expect(participantRef.foreignColumns.map((column) => column.name)).toEqual([
      'group_id',
      'id',
    ]);

    expect(
      config.indexes.some(
        (index) => index.config.name === 'invite_deliveries_group_participant_created_idx',
      ),
    ).toBe(true);

    const columnNames = config.columns.map((column) => column.name);
    for (const forbidden of [
      'token',
      'token_hash',
      'invite_token_hash',
      'invite_url',
      'email',
      'recipient_email',
      'subject',
      'body',
      'html',
      'text',
    ]) {
      expect(columnNames).not.toContain(forbidden);
    }
  });

  it('ships an additive migration that never adds token, URL, email, or message body columns', () => {
    const sql = readFileSync(resolve(process.cwd(), 'drizzle/0004_add_invite_deliveries.sql'), 'utf8');
    expect(sql).toContain('CREATE TYPE "public"."invite_delivery_status" AS ENUM(\'sent\', \'failed\')');
    expect(sql).toContain('CREATE TABLE "invite_deliveries"');
    expect(sql).toContain('"provider_message_id" text');
    expect(sql).toContain('"error_code" text');
    expect(sql).toContain('invite_deliveries_participant_same_group_fk');
    expect(sql).toContain('FOREIGN KEY ("group_id","participant_id") REFERENCES "public"."participants"("group_id","id")');
    expect(sql).toContain('CREATE INDEX "invite_deliveries_group_participant_created_idx"');
    expect(sql).not.toMatch(/\b(token|token_hash|invite_url|email|subject|body|html)\b/i);
  });
});
