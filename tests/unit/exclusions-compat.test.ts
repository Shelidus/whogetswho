import { describe, expect, it } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import { exclusions, groups, participants } from '@/lib/db/schema';
import { createDrizzleGroupStore } from '@/lib/groups/drizzle-store';
import { createDrizzleParticipantStore } from '@/lib/participants/drizzle-store';

const OWNER_ID = '10000000-0000-4000-8000-000000000001';
const GROUP_A = '20000000-0000-4000-8000-000000000001';
const P1 = '30000000-0000-4000-8000-000000000001';
const P2 = '30000000-0000-4000-8000-000000000002';
const NOW = new Date('2026-12-22T12:00:00.000Z');

const dialect = new PgDialect();

function compile(condition: unknown) {
  return dialect.sqlToQuery(condition as SQL);
}

interface RecordedDelete {
  table: unknown;
  condition: unknown;
}

interface RecordedUpdate {
  table: unknown;
  values: Record<string, unknown>;
  condition: unknown;
}

interface RecordedLock {
  table: unknown;
  lock: unknown;
}

function createGroupStoreFakeDb(options: {
  groupRows?: Array<{ id: string; status: string }>;
  updatedRows?: Array<Record<string, unknown>>;
  failOnSelect?: Error;
}) {
  const ops: string[] = [];
  const selectTables: unknown[] = [];
  const selectConditions: Array<{ table: unknown; condition: unknown }> = [];
  const locks: RecordedLock[] = [];
  const deletes: RecordedDelete[] = [];
  const updates: RecordedUpdate[] = [];
  let transactionCount = 0;

  const db = {
    async transaction<T>(callback: (tx: unknown) => Promise<T>): Promise<T> {
      transactionCount += 1;
      const tx = {
        select() {
          let table: unknown;
          const chain = {
            from(nextTable: unknown) {
              table = nextTable;
              selectTables.push(table);
              if (options.failOnSelect) throw options.failOnSelect;
              return chain;
            },
            where(condition: unknown) {
              selectConditions.push({ table, condition });
              return chain;
            },
            limit() {
              return chain;
            },
            for(lock: unknown) {
              locks.push({ table, lock });
              ops.push(`lock:${String(lock)}`);
              return chain;
            },
            then(
              onFulfilled: (value: unknown) => unknown,
              onRejected?: (reason: unknown) => unknown,
            ) {
              const result = table === groups ? (options.groupRows ?? []) : [];
              return Promise.resolve(result).then(onFulfilled, onRejected);
            },
          };
          return chain;
        },
        delete(table: unknown) {
          return {
            async where(condition: unknown) {
              deletes.push({ table, condition });
              ops.push('delete');
            },
          };
        },
        update(table: unknown) {
          return {
            set(values: Record<string, unknown>) {
              return {
                where(condition: unknown) {
                  return {
                    async returning() {
                      updates.push({ table, values, condition });
                      ops.push('update');
                      return options.updatedRows ?? [];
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
  };

  return {
    db: db as unknown as Parameters<typeof createDrizzleGroupStore>[0],
    ops,
    selectTables,
    selectConditions,
    locks,
    deletes,
    updates,
    getTransactionCount: () => transactionCount,
  };
}

function makeUpdatedGroupRow(overrides: Record<string, unknown> = {}) {
  return {
    id: GROUP_A,
    organiserUserId: OWNER_ID,
    type: 'draw',
    status: 'open',
    title: 'Updated exchange',
    occasion: 'Secret Santa',
    eventDate: '2026-12-25',
    budgetMinor: 100000,
    currency: 'INR',
    message: null,
    excludeMode: 'none',
    openJoinTokenHash: null,
    parentGroupId: null,
    drawnAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

describe('group PATCH exclusion-mode compatibility', () => {
  it('clears manual exclusions atomically under the group row lock when switching to none', async () => {
    const updatedRow = makeUpdatedGroupRow();
    const fake = createGroupStoreFakeDb({
      groupRows: [{ id: GROUP_A, status: 'open' }],
      updatedRows: [updatedRow],
    });
    const store = createDrizzleGroupStore(fake.db);

    const result = await store.updateOwnedEditableGroup(GROUP_A, OWNER_ID, {
      title: 'Updated exchange',
      excludeMode: 'none',
    });

    expect(result).toMatchObject({
      id: GROUP_A,
      title: 'Updated exchange',
      occasion: 'Secret Santa',
      eventDate: '2026-12-25',
      budgetMinor: 100000,
      currency: 'INR',
      message: null,
      excludeMode: 'none',
    });
    expect(result?.organiserUserId).toBe(OWNER_ID);
    expect(fake.getTransactionCount()).toBe(1);
    expect(fake.selectTables).toEqual([groups]);
    expect(fake.locks).toEqual([{ table: groups, lock: 'update' }]);
    expect(fake.ops).toEqual(['lock:update', 'update', 'delete']);

    const groupCondition = compile(fake.selectConditions[0]?.condition);
    expect(groupCondition.sql).toContain('organiser_user_id');
    expect(groupCondition.params).toEqual(expect.arrayContaining([GROUP_A, OWNER_ID]));

    expect(fake.deletes).toHaveLength(1);
    expect(fake.deletes[0]?.table).toBe(exclusions);
    const deleteCondition = compile(fake.deletes[0]?.condition);
    expect(deleteCondition.sql).toContain('source');
    expect(deleteCondition.sql).toContain('group_id');
    expect(deleteCondition.params).toEqual(expect.arrayContaining([GROUP_A, 'manual']));

    expect(fake.updates).toHaveLength(1);
    expect(fake.updates[0]?.table).toBe(groups);
    expect(fake.updates[0]?.values).toMatchObject({
      title: 'Updated exchange',
      excludeMode: 'none',
    });
    expect(fake.updates[0]?.values.updatedAt).toBeInstanceOf(Date);
    expect(Object.keys(fake.updates[0]?.values ?? {}).sort()).toEqual([
      'excludeMode',
      'title',
      'updatedAt',
    ]);
    const updateCondition = compile(fake.updates[0]?.condition);
    expect(updateCondition.params).toEqual(expect.arrayContaining([GROUP_A, OWNER_ID]));
  });

  it('does not delete exclusion rows for metadata-only or manual-mode updates', async () => {
    for (const data of [
      { title: 'Metadata only' },
      { excludeMode: 'manual' as const },
      { title: 'Metadata plus manual', excludeMode: 'manual' as const },
    ]) {
      const fake = createGroupStoreFakeDb({
        groupRows: [{ id: GROUP_A, status: 'open' }],
        updatedRows: [makeUpdatedGroupRow({ ...data })],
      });
      const result = await createDrizzleGroupStore(fake.db).updateOwnedEditableGroup(
        GROUP_A,
        OWNER_ID,
        data,
      );
      expect(result).not.toBeNull();
      expect(fake.deletes).toHaveLength(0);
      expect(fake.ops).toEqual(['lock:update', 'update']);
      expect(fake.updates).toHaveLength(1);
    }
  });

  it.each([
    ['missing', [], null],
    ['drawn', [{ id: GROUP_A, status: 'drawn' }], null],
    ['archived', [{ id: GROUP_A, status: 'archived' }], null],
  ] as const)(
    'returns null without cleanup for %s or non-editable groups',
    async (_label, groupRows, expected) => {
      const fake = createGroupStoreFakeDb({
        groupRows: [...groupRows],
        updatedRows: [makeUpdatedGroupRow()],
      });
      const result = await createDrizzleGroupStore(fake.db).updateOwnedEditableGroup(
        GROUP_A,
        OWNER_ID,
        { title: 'No write', excludeMode: 'none' },
      );

      expect(result).toBe(expected);
      expect(fake.locks).toEqual([{ table: groups, lock: 'update' }]);
      expect(fake.deletes).toHaveLength(0);
      expect(fake.updates).toHaveLength(0);
      expect(fake.ops).toEqual(['lock:update']);
    },
  );

  it('returns null without cleanup when the guarded update returns no row', async () => {
    const fake = createGroupStoreFakeDb({
      groupRows: [{ id: GROUP_A, status: 'open' }],
      updatedRows: [],
    });
    const result = await createDrizzleGroupStore(fake.db).updateOwnedEditableGroup(
      GROUP_A,
      OWNER_ID,
      { excludeMode: 'none' },
    );
    expect(result).toBeNull();
    expect(fake.ops).toEqual(['lock:update', 'update']);
    expect(fake.deletes).toHaveLength(0);
  });

  it('propagates fake group transaction errors without claiming live rollback verification', async () => {
    const failure = new Error('forced group transaction failure');
    const fake = createGroupStoreFakeDb({ failOnSelect: failure });
    // The fake throws before any read/write; it verifies transaction entry and
    // error propagation only, not PostgreSQL rollback or row-lock concurrency.
    await expect(
      createDrizzleGroupStore(fake.db).updateOwnedEditableGroup(GROUP_A, OWNER_ID, {
        excludeMode: 'none',
      }),
    ).rejects.toBe(failure);
    expect(fake.getTransactionCount()).toBe(1);
  });
});

interface ParticipantRow {
  id: string;
  name: string;
  email: string | null;
  participatesInDraw: boolean;
  isOrganiser: boolean;
  inviteStatus: string;
  createdAt: Date;
}

function makeParticipantRow(overrides: Partial<ParticipantRow> = {}): ParticipantRow {
  return {
    id: P1,
    name: 'Alice',
    email: null,
    participatesInDraw: false,
    isOrganiser: false,
    inviteStatus: 'pending',
    createdAt: NOW,
    ...overrides,
  };
}

function createParticipantStoreFakeDb(options: {
  selectResults: unknown[][];
  updateRows?: ParticipantRow[];
  failOnSelect?: Error;
}) {
  const ops: string[] = [];
  const selectTables: unknown[] = [];
  const selectConditions: Array<{ table: unknown; condition: unknown }> = [];
  const locks: RecordedLock[] = [];
  const deletes: RecordedDelete[] = [];
  const updates: Array<{
    table: unknown;
    values: Record<string, unknown>;
    condition: unknown;
  }> = [];
  let selectIndex = 0;
  let transactionCount = 0;

  const db = {
    async transaction<T>(callback: (tx: unknown) => Promise<T>): Promise<T> {
      transactionCount += 1;
      const tx = {
        select() {
          let table: unknown;
          const chain = {
            from(nextTable: unknown) {
              table = nextTable;
              selectTables.push(table);
              if (options.failOnSelect) throw options.failOnSelect;
              return chain;
            },
            where(condition: unknown) {
              selectConditions.push({ table, condition });
              return chain;
            },
            limit() {
              return chain;
            },
            for(lock: unknown) {
              locks.push({ table, lock });
              ops.push(`lock:${String(lock)}`);
              return chain;
            },
            then(
              onFulfilled: (value: unknown) => unknown,
              onRejected?: (reason: unknown) => unknown,
            ) {
              const result = options.selectResults[selectIndex] ?? [];
              selectIndex += 1;
              return Promise.resolve(result).then(onFulfilled, onRejected);
            },
          };
          return chain;
        },
        delete(table: unknown) {
          return {
            async where(condition: unknown) {
              deletes.push({ table, condition });
              ops.push('delete');
            },
          };
        },
        update(table: unknown) {
          return {
            set(values: Record<string, unknown>) {
              return {
                where(condition: unknown) {
                  return {
                    async returning() {
                      updates.push({ table, values, condition });
                      ops.push('update');
                      return options.updateRows ?? [];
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
  };

  return {
    db: db as unknown as Parameters<typeof createDrizzleParticipantStore>[0],
    ops,
    selectTables,
    selectConditions,
    locks,
    deletes,
    updates,
    getTransactionCount: () => transactionCount,
    getSelectIndex: () => selectIndex,
  };
}

describe('participant opt-out exclusion compatibility', () => {
  it('removes giver and receiver exclusion rows in the update transaction on true->false', async () => {
    const updatedRow = makeParticipantRow({
      name: 'Alicia',
      participatesInDraw: false,
    });
    const fake = createParticipantStoreFakeDb({
      selectResults: [
        [{ status: 'open' }],
        [{ id: P1, participatesInDraw: true }],
        [
          { id: P1, name: 'Alice' },
          { id: P2, name: 'Bob' },
        ],
      ],
      updateRows: [updatedRow],
    });
    const store = createDrizzleParticipantStore(fake.db);

    const result = await store.updateParticipant(GROUP_A, OWNER_ID, P1.toUpperCase(), {
      name: 'Alicia',
      participatesInDraw: false,
    });

    expect(result).toEqual({
      status: 'updated',
      participant: {
        id: P1,
        name: 'Alicia',
        hasEmail: false,
        participatesInDraw: false,
        isOrganiser: false,
        inviteStatus: 'pending',
        createdAt: NOW,
      },
    });
    expect(fake.getTransactionCount()).toBe(1);
    expect(fake.getSelectIndex()).toBe(3);
    expect(fake.locks).toEqual([{ table: groups, lock: 'update' }]);
    expect(fake.ops).toEqual(['lock:update', 'update', 'delete']);
    expect(fake.selectTables).toEqual([groups, participants, participants]);
    expect(fake.updates).toHaveLength(1);
    expect(fake.updates[0]?.table).toBe(participants);
    expect(fake.updates[0]?.values).toEqual({
      name: 'Alicia',
      participatesInDraw: false,
    });
    const updateCondition = compile(fake.updates[0]?.condition);
    expect(updateCondition.params).toEqual(expect.arrayContaining([GROUP_A, P1]));

    expect(fake.deletes).toHaveLength(1);
    expect(fake.deletes[0]?.table).toBe(exclusions);
    const deleteCondition = compile(fake.deletes[0]?.condition);
    expect(deleteCondition.sql).toContain('group_id');
    expect(deleteCondition.sql).toContain('giver_id');
    expect(deleteCondition.sql).toContain('excluded_receiver_id');
    expect(deleteCondition.params).toContain(GROUP_A);
    expect(deleteCondition.params.filter((param) => param === P1)).toHaveLength(2);
  });

  it('does not delete exclusion rows for name-only or non-opt-out updates', async () => {
    const nameOnly = createParticipantStoreFakeDb({
      selectResults: [
        [{ status: 'open' }],
        [{ id: P1, participatesInDraw: true }],
        [
          { id: P1, name: 'Alice' },
          { id: P2, name: 'Bob' },
        ],
      ],
      updateRows: [makeParticipantRow({ name: 'Alicia', participatesInDraw: true })],
    });
    const nameResult = await createDrizzleParticipantStore(nameOnly.db).updateParticipant(
      GROUP_A,
      OWNER_ID,
      P1,
      { name: 'Alicia' },
    );
    expect(nameResult.status).toBe('updated');
    expect(nameOnly.updates[0]?.values).toEqual({ name: 'Alicia' });
    expect(nameOnly.deletes).toHaveLength(0);
    expect(nameOnly.ops).toEqual(['lock:update', 'update']);

    for (const [current, next, expectedNext] of [
      [false, false, false],
      [false, true, true],
      [true, true, true],
    ] as const) {
      const fake = createParticipantStoreFakeDb({
        selectResults: [[{ status: 'open' }], [{ id: P1, participatesInDraw: current }]],
        updateRows: [makeParticipantRow({ participatesInDraw: expectedNext })],
      });
      const result = await createDrizzleParticipantStore(fake.db).updateParticipant(
        GROUP_A,
        OWNER_ID,
        P1,
        { participatesInDraw: next },
      );
      expect(result.status).toBe('updated');
      expect(fake.deletes).toHaveLength(0);
      expect(fake.ops).toEqual(['lock:update', 'update']);
    }
  });

  it('preserves missing/non-editable/missing-participant outcomes without cleanup', async () => {
    for (const status of ['drawn', 'archived'] as const) {
      const fake = createParticipantStoreFakeDb({
        selectResults: [[{ status }]],
      });
      const result = await createDrizzleParticipantStore(fake.db).updateParticipant(
        GROUP_A,
        OWNER_ID,
        P1,
        { participatesInDraw: false },
      );
      expect(result).toEqual({ status: 'group_not_editable' });
      expect(fake.selectTables).toEqual([groups]);
      expect(fake.updates).toHaveLength(0);
      expect(fake.deletes).toHaveLength(0);
    }

    const missingGroup = createParticipantStoreFakeDb({ selectResults: [[]] });
    expect(
      await createDrizzleParticipantStore(missingGroup.db).updateParticipant(
        GROUP_A,
        OWNER_ID,
        P1,
        { participatesInDraw: false },
      ),
    ).toEqual({ status: 'group_not_found' });
    expect(missingGroup.updates).toHaveLength(0);
    expect(missingGroup.deletes).toHaveLength(0);

    const missingParticipant = createParticipantStoreFakeDb({
      selectResults: [[{ status: 'open' }], []],
    });
    expect(
      await createDrizzleParticipantStore(missingParticipant.db).updateParticipant(
        GROUP_A,
        OWNER_ID,
        P1,
        { participatesInDraw: false },
      ),
    ).toEqual({ status: 'participant_not_found' });
    expect(missingParticipant.updates).toHaveLength(0);
    expect(missingParticipant.deletes).toHaveLength(0);
  });

  it('does not delete when the participant update returns no row', async () => {
    const fake = createParticipantStoreFakeDb({
      selectResults: [[{ status: 'open' }], [{ id: P1, participatesInDraw: true }]],
      updateRows: [],
    });
    const result = await createDrizzleParticipantStore(fake.db).updateParticipant(
      GROUP_A,
      OWNER_ID,
      P1,
      { participatesInDraw: false },
    );
    expect(result).toEqual({ status: 'participant_not_found' });
    expect(fake.ops).toEqual(['lock:update', 'update']);
    expect(fake.deletes).toHaveLength(0);
  });

  it('propagates fake participant transaction errors without claiming live rollback verification', async () => {
    const failure = new Error('forced participant transaction failure');
    const fake = createParticipantStoreFakeDb({
      selectResults: [],
      failOnSelect: failure,
    });
    // The fake throws before any read/write; live rollback, locks, and concurrent
    // opt-out/exclusion races remain unverified without PostgreSQL.
    await expect(
      createDrizzleParticipantStore(fake.db).updateParticipant(GROUP_A, OWNER_ID, P1, {
        participatesInDraw: false,
      }),
    ).rejects.toBe(failure);
    expect(fake.getTransactionCount()).toBe(1);
  });
});
