import { describe, expect, it } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import { createDrizzleInvitationStore } from '@/lib/invitations/drizzle-store';
import { groups, participants } from '@/lib/db/schema';

const TOKEN_HASH = 'a'.repeat(64);
const GROUP_ID = '20000000-0000-4000-8000-000000000001';
const P1 = '30000000-0000-4000-8000-000000000001';
const USER_ID = '10000000-0000-4000-8000-000000000001';
const OTHER_USER_ID = '10000000-0000-4000-8000-000000000002';

const dialect = new PgDialect();

function baseRow(overrides: Record<string, unknown> = {}) {
  return {
    groupTitle: 'Office Secret Santa',
    groupType: 'draw',
    groupStatus: 'open',
    groupOccasion: 'Secret Santa',
    groupEventDate: '2026-12-25',
    groupBudgetMinor: 50000,
    groupCurrency: 'INR',
    groupDescription: 'Keep it fun!',
    participantId: P1,
    participantName: 'Sam',
    participantInviteStatus: 'pending',
    participantGroupId: GROUP_ID,
    participantEmail: 'sam@example.com',
    participantUserId: null,
    ...overrides,
  };
}

type RecordRow = Record<string, unknown>;

function projectRow(row: RecordRow, selection?: unknown) {
  if (!selection || typeof selection !== 'object') return { ...row };
  const projected: RecordRow = {};
  for (const key of Object.keys(selection as Record<string, unknown>)) {
    projected[key] = row[key];
  }
  return projected;
}

function createInvitationStoreFakeDb(options: {
  rows?: Array<Record<string, unknown>>;
  acceptRows?: Array<Record<string, unknown>>;
  failUpdate?: boolean;
}) {
  const selects: Array<{
    table: unknown;
    joinTable: unknown;
    condition: unknown;
    lock: unknown;
    lockConfig: unknown;
    selection: unknown;
  }> = [];
  const updates: Array<{ table: unknown; values: RecordRow; condition: unknown }> = [];
  let transactionCount = 0;
  const stagedUpdates: RecordRow[] = [];

  function makeSelect(source: RecordRow[], isTx: boolean) {
    return function select(selection?: unknown) {
      let table: unknown;
      let joinTable: unknown;
      let condition: unknown;
      let lock: unknown;
      let lockConfig: unknown;
      const chain = {
        from(nextTable: unknown) {
          table = nextTable;
          return chain;
        },
        innerJoin(nextTable: unknown) {
          joinTable = nextTable;
          return chain;
        },
        where(nextCondition: unknown) {
          condition = nextCondition;
          return chain;
        },
        limit() {
          return chain;
        },
        for(lockValue: unknown, config?: unknown) {
          lock = lockValue;
          lockConfig = config;
          return chain;
        },
        then(
          onFulfilled: (value: unknown) => unknown,
          onRejected?: (reason: unknown) => unknown,
        ) {
          if (isTx) {
            selects.push({ table, joinTable, condition, lock, lockConfig, selection });
          } else {
            selects.push({ table, joinTable, condition, lock, lockConfig, selection });
          }
          return Promise.resolve(source.map((row) => projectRow(row, selection))).then(
            onFulfilled,
            onRejected,
          );
        },
      };
      return chain;
    };
  }

  const db = {
    select: makeSelect(options.rows ?? [], false),
    async transaction<T>(callback: (tx: unknown) => Promise<T>): Promise<T> {
      transactionCount += 1;
      const tx = {
        select: makeSelect(options.acceptRows ?? options.rows ?? [], true),
        update(table: unknown) {
          return {
            set(values: RecordRow) {
              return {
                async where(condition: unknown) {
                  updates.push({ table, values: { ...values }, condition });
                  stagedUpdates.push({ ...values });
                },
              };
            },
          };
        },
      };
      if (options.failUpdate) {
        // Simulated failure only; fake rollback semantics are not a PostgreSQL test.
        throw new Error('simulated transaction failure');
      }
      return callback(tx);
    },
  };

  return {
    db: db as unknown as Parameters<typeof createDrizzleInvitationStore>[0],
    selects,
    updates,
    stagedUpdates,
    getTransactionCount: () => transactionCount,
  };
}

describe('Drizzle invitation store lookup', () => {
  it('looks up by token hash and returns only safe group/participant fields', async () => {
    const fake = createInvitationStoreFakeDb({
      rows: [
        baseRow({
          inviteTokenHash: TOKEN_HASH,
          participantEmail: 'sam@example.com',
          participantUserId: USER_ID,
          participantRevealedAt: null,
        }),
      ],
    });
    const store = createDrizzleInvitationStore(fake.db);

    const result = await store.findInvitationByTokenHash(TOKEN_HASH);

    expect(result).toEqual({
      status: 'found',
      group: {
        title: 'Office Secret Santa',
        type: 'draw',
        status: 'open',
        occasion: 'Secret Santa',
        eventDate: '2026-12-25',
        budgetMinor: 50000,
        currency: 'INR',
        description: 'Keep it fun!',
      },
      participant: { name: 'Sam', inviteStatus: 'pending' },
    });
    const text = JSON.stringify(result);
    expect(text).not.toContain('sam@example.com');
    expect(text).not.toContain(USER_ID);
    expect(text).not.toContain(TOKEN_HASH);
    expect(text).not.toContain('assignments');
    expect(text).not.toContain('inviteTokenHash');

    expect(fake.selects).toHaveLength(1);
    expect(fake.selects[0]?.table).toBe(participants);
    expect(fake.selects[0]?.joinTable).toBe(groups);
    const compiled = dialect.sqlToQuery(fake.selects[0]!.condition as SQL);
    expect(compiled.sql).toContain('"participants"."invite_token_hash" =');
    expect(compiled.params).toEqual([TOKEN_HASH]);
    expect(fake.getTransactionCount()).toBe(0);
  });

  it('returns not_found without accepting or updating anything', async () => {
    const fake = createInvitationStoreFakeDb({ rows: [] });
    const store = createDrizzleInvitationStore(fake.db);
    await expect(store.findInvitationByTokenHash(TOKEN_HASH)).resolves.toEqual({
      status: 'not_found',
    });
    expect(fake.updates).toHaveLength(0);
  });
});

describe('Drizzle invitation acceptance', () => {
  it('locks the participant row, moves pending to joined, and preserves opened_reveal', async () => {
    const fake = createInvitationStoreFakeDb({ acceptRows: [baseRow()] });
    const store = createDrizzleInvitationStore(fake.db);

    const result = await store.acceptInvitationByTokenHash(TOKEN_HASH, null);

    expect(result).toEqual({
      status: 'accepted',
      group: expect.objectContaining({ title: 'Office Secret Santa' }),
      participant: { name: 'Sam', inviteStatus: 'joined' },
    });
    expect(fake.selects[0]?.lock).toBe('update');
    expect(fake.selects[0]?.lockConfig).toEqual({ of: participants });
    expect(fake.updates).toEqual([
      {
        table: participants,
        values: { inviteStatus: 'joined' },
        condition: expect.anything(),
      },
    ]);
    const updateSql = dialect.sqlToQuery(fake.updates[0]!.condition as SQL);
    expect(updateSql.params).toEqual([P1]);
    expect(JSON.stringify(fake.updates[0]!.values)).not.toContain('revealedAt');
    expect(JSON.stringify(fake.updates[0]!.values)).not.toContain('opened_reveal');

    const revealFake = createInvitationStoreFakeDb({
      acceptRows: [baseRow({ participantInviteStatus: 'opened_reveal' })],
    });
    const revealStore = createDrizzleInvitationStore(revealFake.db);
    const revealResult = await revealStore.acceptInvitationByTokenHash(TOKEN_HASH, {
      id: USER_ID,
      email: 'OTHER@example.com',
    });
    expect(revealResult).toMatchObject({
      status: 'accepted',
      participant: { inviteStatus: 'opened_reveal' },
    });
    expect(revealFake.updates).toHaveLength(0);
  });

  it('links userId only when authenticated email matches stored participant email', async () => {
    const pendingFake = createInvitationStoreFakeDb({
      acceptRows: [baseRow({ participantEmail: '  Sam@Example.com ' })],
    });
    await createDrizzleInvitationStore(pendingFake.db).acceptInvitationByTokenHash(TOKEN_HASH, {
      id: USER_ID,
      email: 'sam@example.com',
    });
    expect(pendingFake.updates[0]?.values).toEqual({
      inviteStatus: 'joined',
      userId: USER_ID,
    });

    const joinedFake = createInvitationStoreFakeDb({
      acceptRows: [
        baseRow({
          participantInviteStatus: 'joined',
          participantEmail: 'SAM@example.com',
        }),
      ],
    });
    const joinedResult = await createDrizzleInvitationStore(
      joinedFake.db,
    ).acceptInvitationByTokenHash(TOKEN_HASH, {
      id: USER_ID,
      email: 'sam@example.com',
    });
    expect(joinedResult).toMatchObject({
      status: 'accepted',
      participant: { inviteStatus: 'joined' },
    });
    expect(joinedFake.updates).toHaveLength(1);
    expect(joinedFake.updates[0]?.values).toEqual({ userId: USER_ID });
  });

  it('does not overwrite an existing userId or link a mismatched email', async () => {
    const linkedFake = createInvitationStoreFakeDb({
      acceptRows: [
        baseRow({
          participantEmail: 'sam@example.com',
          participantUserId: OTHER_USER_ID,
        }),
      ],
    });
    const linked = await createDrizzleInvitationStore(linkedFake.db).acceptInvitationByTokenHash(
      TOKEN_HASH,
      { id: USER_ID, email: 'sam@example.com' },
    );
    expect(linked).toMatchObject({
      participant: { inviteStatus: 'joined' },
    });
    // Pending still joins, but the existing userId is preserved.
    expect(linkedFake.updates[0]?.values).toEqual({ inviteStatus: 'joined' });

    const mismatchFake = createInvitationStoreFakeDb({
      acceptRows: [
        baseRow({
          participantInviteStatus: 'joined',
          participantEmail: 'sam@example.com',
        }),
      ],
    });
    await createDrizzleInvitationStore(mismatchFake.db).acceptInvitationByTokenHash(TOKEN_HASH, {
      id: USER_ID,
      email: 'someone-else@example.com',
    });
    expect(mismatchFake.updates).toHaveLength(0);
  });

  it('returns not_found and performs no update when the token hash has rotated', async () => {
    const fake = createInvitationStoreFakeDb({ acceptRows: [] });
    const result = await createDrizzleInvitationStore(fake.db).acceptInvitationByTokenHash(
      TOKEN_HASH,
      { id: USER_ID, email: 'sam@example.com' },
    );
    expect(result).toEqual({ status: 'not_found' });
    expect(fake.updates).toHaveLength(0);
    expect(fake.getTransactionCount()).toBe(1);
  });

  it('never selects or updates assignments and never returns email/userId/token hash', async () => {
    const fake = createInvitationStoreFakeDb({
      acceptRows: [
        baseRow({
          participantEmail: 'sam@example.com',
          participantUserId: null,
          inviteTokenHash: TOKEN_HASH,
          participantRevealedAt: null,
        }),
      ],
    });
    const result = await createDrizzleInvitationStore(fake.db).acceptInvitationByTokenHash(
      TOKEN_HASH,
      { id: USER_ID, email: 'sam@example.com' },
    );
    const text = JSON.stringify(result);
    expect(text).not.toContain('sam@example.com');
    expect(text).not.toContain(USER_ID);
    expect(text).not.toContain(TOKEN_HASH);
    expect(text).not.toContain('assignments');
    expect(text).not.toContain('revealedAt');
    expect(fake.selects.every((entry) => entry.table !== undefined)).toBe(true);
    expect(fake.selects[0]?.table).toBe(participants);
    expect(fake.selects[0]?.joinTable).toBe(groups);
    const selectSql = dialect.sqlToQuery(fake.selects[0]!.condition as SQL);
    expect(selectSql.params).toEqual([TOKEN_HASH]);
  });
});
