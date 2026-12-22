import { describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import { createDrizzleExclusionStore } from '@/lib/exclusions/drizzle-store';
import { exclusions, groups, participants } from '@/lib/db/schema';

const drawMocks = vi.hoisted(() => ({ generateAssignments: vi.fn() }));
vi.mock('@/lib/matching/draw', () => drawMocks);

const OWNER_ID = '10000000-0000-4000-8000-000000000001';
const GROUP_A = '20000000-0000-4000-8000-000000000001';
const P1 = '30000000-0000-4000-8000-000000000001';
const P2 = '30000000-0000-4000-8000-000000000002';
const P3 = '30000000-0000-4000-8000-000000000003';
const P4 = '30000000-0000-4000-8000-000000000004';
const P5 = '30000000-0000-4000-8000-000000000005';

const dialect = new PgDialect();

function compile(condition: unknown) {
  return dialect.sqlToQuery(condition as SQL);
}

interface FakeGroupRow {
  status: string;
  type: string;
}

interface RecordedDelete {
  table: unknown;
  condition: unknown;
}

interface RecordedInsert {
  table: unknown;
  values: Array<Record<string, unknown>>;
}

interface RecordedUpdate {
  table: unknown;
  values: Record<string, unknown>;
  condition: unknown;
}

function createExclusionStoreFakeDb(
  options: {
    groupRows?: FakeGroupRow[];
    activeRows?: Array<{ id: string }>;
    failOnFirstSelect?: Error;
  } = {},
) {
  const ops: string[] = [];
  const selectTables: unknown[] = [];
  const selectConditions: Array<{ table: unknown; condition: unknown }> = [];
  const orderByArgs: unknown[][] = [];
  const locks: Array<{ table: unknown; lock: unknown }> = [];
  const deletes: RecordedDelete[] = [];
  const inserts: RecordedInsert[] = [];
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
              if (options.failOnFirstSelect) throw options.failOnFirstSelect;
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
            orderBy(...args: unknown[]) {
              orderByArgs.push(args);
              return chain;
            },
            then(
              onFulfilled: (value: unknown) => unknown,
              onRejected?: (reason: unknown) => unknown,
            ) {
              const result =
                table === groups
                  ? (options.groupRows ?? [])
                  : table === participants
                    ? (options.activeRows ?? [])
                    : [];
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
        insert(table: unknown) {
          return {
            async values(values: Array<Record<string, unknown>>) {
              inserts.push({ table, values });
              ops.push(`insert:${values.length}`);
              return values;
            },
          };
        },
        update(table: unknown) {
          return {
            set(values: Record<string, unknown>) {
              return {
                async where(condition: unknown) {
                  updates.push({ table, values, condition });
                  ops.push('update');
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
    db: db as unknown as Parameters<typeof createDrizzleExclusionStore>[0],
    ops,
    selectTables,
    selectConditions,
    orderByArgs,
    locks,
    deletes,
    inserts,
    updates,
    getTransactionCount: () => transactionCount,
  };
}

function fourActiveRows() {
  return [P1, P2, P3, P4].map((id) => ({ id }));
}

describe('Drizzle exclusion store', () => {
  it('locks the owned group row, replaces manual rows, expands rules, and returns canonical rules', async () => {
    // Fake transaction/query stubs verify builder calls and ordering only.
    // Live PostgreSQL rollback, locking, constraints, and concurrency remain unverified.
    const fake = createExclusionStoreFakeDb({
      groupRows: [{ status: 'open', type: 'draw' }],
      activeRows: fourActiveRows(),
    });
    const store = createDrizzleExclusionStore(fake.db);

    const result = await store.replaceExclusions(GROUP_A, OWNER_ID, {
      excludeMode: 'manual',
      rules: [
        {
          giverId: P2.toUpperCase(),
          excludedId: P3.toUpperCase(),
          direction: 'mutual',
        },
        {
          giverId: P1.toUpperCase(),
          excludedId: P4.toUpperCase(),
          direction: 'one_way',
        },
      ],
    });

    expect(result).toEqual({
      status: 'updated',
      rules: [
        { giverId: P1, excludedId: P4, direction: 'one_way' },
        { giverId: P2, excludedId: P3, direction: 'mutual' },
      ],
    });
    expect(fake.getTransactionCount()).toBe(1);
    expect(fake.selectTables).toEqual([groups, participants]);
    expect(fake.locks).toHaveLength(1);
    expect(fake.locks[0]?.table).toBe(groups);
    expect(fake.locks[0]?.lock).toBe('update');
    expect(fake.ops).toEqual(['lock:update', 'delete', 'insert:3', 'update']);

    const groupCondition = compile(fake.selectConditions[0]?.condition);
    expect(groupCondition.sql).toContain('organiser_user_id');
    expect(groupCondition.params).toEqual(expect.arrayContaining([GROUP_A, OWNER_ID]));

    const activeCondition = compile(fake.selectConditions[1]?.condition);
    expect(activeCondition.sql).toContain('participates_in_draw');
    expect(activeCondition.params).toEqual(expect.arrayContaining([GROUP_A, true]));
    expect(fake.orderByArgs[0]).toHaveLength(2);
    expect(compile(fake.orderByArgs[0]?.[0]).sql).toContain('created_at');
    expect(compile(fake.orderByArgs[0]?.[1]).sql).toContain('id');

    expect(fake.deletes).toHaveLength(1);
    expect(fake.deletes[0]?.table).toBe(exclusions);
    const deleteCondition = compile(fake.deletes[0]?.condition);
    expect(deleteCondition.sql).toContain('source');
    expect(deleteCondition.params).toEqual(expect.arrayContaining([GROUP_A, 'manual']));

    expect(fake.inserts).toHaveLength(1);
    expect(fake.inserts[0]?.table).toBe(exclusions);
    expect(fake.inserts[0]?.values).toEqual([
      { groupId: GROUP_A, giverId: P1, excludedReceiverId: P4, source: 'manual' },
      { groupId: GROUP_A, giverId: P2, excludedReceiverId: P3, source: 'manual' },
      { groupId: GROUP_A, giverId: P3, excludedReceiverId: P2, source: 'manual' },
    ]);

    expect(fake.updates).toHaveLength(1);
    expect(fake.updates[0]?.table).toBe(groups);
    expect(fake.updates[0]?.values).toHaveProperty('excludeMode', 'manual');
    expect(fake.updates[0]?.values.updatedAt).toBeInstanceOf(Date);
    expect(Object.keys(fake.updates[0]?.values ?? {}).sort()).toEqual(['excludeMode', 'updatedAt']);
    const updateCondition = compile(fake.updates[0]?.condition);
    expect(updateCondition.params).toEqual(expect.arrayContaining([GROUP_A, OWNER_ID]));
    expect(drawMocks.generateAssignments).not.toHaveBeenCalled();
  });

  it('clears only manual rows when switching to none', async () => {
    const fake = createExclusionStoreFakeDb({
      groupRows: [{ status: 'draft', type: 'draw' }],
      activeRows: fourActiveRows(),
    });
    const store = createDrizzleExclusionStore(fake.db);

    const result = await store.replaceExclusions(GROUP_A, OWNER_ID, {
      excludeMode: 'none',
      rules: [],
    });

    expect(result).toEqual({ status: 'updated', rules: [] });
    expect(fake.ops).toEqual(['lock:update', 'delete', 'update']);
    expect(fake.deletes).toHaveLength(1);
    expect(fake.deletes[0]?.table).toBe(exclusions);
    const deleteCondition = compile(fake.deletes[0]?.condition);
    expect(deleteCondition.sql).toContain('source');
    expect(deleteCondition.params).toEqual(expect.arrayContaining([GROUP_A, 'manual']));
    expect(fake.inserts).toHaveLength(0);
    expect(fake.updates[0]?.values).toHaveProperty('excludeMode', 'none');
    expect(fake.updates[0]?.values.updatedAt).toBeInstanceOf(Date);
  });

  it('replaces existing manual rows with an empty manual mode list', async () => {
    const fake = createExclusionStoreFakeDb({
      groupRows: [{ status: 'open', type: 'draw' }],
      activeRows: fourActiveRows(),
    });
    const store = createDrizzleExclusionStore(fake.db);

    const result = await store.replaceExclusions(GROUP_A, OWNER_ID, {
      excludeMode: 'manual',
      rules: [],
    });

    expect(result).toEqual({ status: 'updated', rules: [] });
    expect(fake.deletes).toHaveLength(1);
    expect(fake.inserts).toHaveLength(0);
    expect(fake.updates[0]?.values).toHaveProperty('excludeMode', 'manual');
  });

  it('chunks expanded directed rows at 1000 rows per insert', async () => {
    const participantIds = Array.from(
      { length: 500 },
      (_, index) => `30000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
    );
    const rules = participantIds.flatMap((giverId, index) =>
      [1, 2, 3].map((offset) => ({
        giverId,
        excludedId: participantIds[(index + offset) % participantIds.length]!,
        direction: 'one_way' as const,
      })),
    );
    const fake = createExclusionStoreFakeDb({
      groupRows: [{ status: 'open', type: 'draw' }],
      activeRows: participantIds.map((id) => ({ id })),
    });
    const store = createDrizzleExclusionStore(fake.db);

    const result = await store.replaceExclusions(GROUP_A, OWNER_ID, {
      excludeMode: 'manual',
      rules,
    });

    expect(result.status).toBe('updated');
    if (result.status === 'updated') {
      expect(result.rules).toHaveLength(1500);
    }
    expect(fake.inserts.map((insert) => insert.values.length)).toEqual([1000, 500]);
    expect(fake.inserts.every((insert) => insert.table === exclusions)).toBe(true);
    expect(
      fake.inserts
        .flatMap((insert) => insert.values)
        .every((value) => value.source === 'manual' && value.groupId === GROUP_A),
    ).toBe(true);
    expect(fake.inserts.flatMap((insert) => insert.values)).toHaveLength(1500);
    expect(fake.ops).toEqual(['lock:update', 'delete', 'insert:1000', 'insert:500', 'update']);
  });

  it('rejects invalid rules before opening a transaction', async () => {
    const fake = createExclusionStoreFakeDb();
    const store = createDrizzleExclusionStore(fake.db);

    const noneWithRules = await store.replaceExclusions(GROUP_A, OWNER_ID, {
      excludeMode: 'none',
      rules: [{ giverId: P1, excludedId: P2, direction: 'mutual' }],
    });
    expect(noneWithRules).toEqual({
      status: 'invalid_rules',
      fieldErrors: { rules: ['Exclusions must be empty when excludeMode is none.'] },
    });

    for (const rules of [
      [{ giverId: P1, excludedId: P1, direction: 'mutual' as const }],
      [
        { giverId: P1, excludedId: P2, direction: 'mutual' as const },
        { giverId: P2, excludedId: P1, direction: 'mutual' as const },
      ],
      [
        { giverId: P1, excludedId: P2, direction: 'mutual' as const },
        { giverId: P1, excludedId: P2, direction: 'one_way' as const },
      ],
    ]) {
      const result = await store.replaceExclusions(GROUP_A, OWNER_ID, {
        excludeMode: 'manual',
        rules,
      });
      expect(result.status).toBe('invalid_rules');
    }

    expect(fake.getTransactionCount()).toBe(0);
  });

  it.each([
    ['missing group', [], 'group_not_found'],
    ['drawn group', [{ status: 'drawn', type: 'draw' }], 'group_not_editable'],
    ['archived group', [{ status: 'archived', type: 'draw' }], 'group_not_editable'],
    ['wishlist-only group', [{ status: 'open', type: 'wishlist_only' }], 'group_invalid_settings'],
  ] as const)('returns %s outcome without writes', async (_label, groupRows, expected) => {
    const fake = createExclusionStoreFakeDb({
      groupRows: [...groupRows],
      activeRows: fourActiveRows(),
    });
    const store = createDrizzleExclusionStore(fake.db);

    const result = await store.replaceExclusions(GROUP_A, OWNER_ID, {
      excludeMode: 'manual',
      rules: [],
    });

    expect(result).toEqual({ status: expected });
    expect(fake.selectTables).toEqual([groups]);
    expect(fake.deletes).toHaveLength(0);
    expect(fake.inserts).toHaveLength(0);
    expect(fake.updates).toHaveLength(0);
  });

  it('rejects inactive, foreign, and unknown participant references without writes', async () => {
    const fake = createExclusionStoreFakeDb({
      groupRows: [{ status: 'open', type: 'draw' }],
      activeRows: fourActiveRows(),
    });
    const store = createDrizzleExclusionStore(fake.db);

    const inactive = await store.replaceExclusions(GROUP_A, OWNER_ID, {
      excludeMode: 'manual',
      rules: [{ giverId: P5.toUpperCase(), excludedId: P1.toUpperCase(), direction: 'one_way' }],
    });
    expect(inactive).toEqual({
      status: 'invalid_rules',
      fieldErrors: {
        'rules.0.giverId': [
          'Exclusion references a participant who is not an active drawer in this group.',
        ],
      },
    });

    const unknown = await store.replaceExclusions(GROUP_A, OWNER_ID, {
      excludeMode: 'manual',
      rules: [{ giverId: P1, excludedId: P5, direction: 'one_way' }],
    });
    expect(unknown).toEqual({
      status: 'invalid_rules',
      fieldErrors: {
        'rules.0.excludedId': [
          'Exclusion references a participant who is not an active drawer in this group.',
        ],
      },
    });
    expect(fake.deletes).toHaveLength(0);
    expect(fake.inserts).toHaveLength(0);
    expect(fake.updates).toHaveLength(0);
  });

  it('returns infeasible feasibility diagnostics without writing or changing mode', async () => {
    const fake = createExclusionStoreFakeDb({
      groupRows: [{ status: 'open', type: 'draw' }],
      activeRows: fourActiveRows(),
    });
    const store = createDrizzleExclusionStore(fake.db);

    const result = await store.replaceExclusions(GROUP_A, OWNER_ID, {
      excludeMode: 'manual',
      rules: [
        { giverId: P1, excludedId: P2, direction: 'one_way' },
        { giverId: P1, excludedId: P3, direction: 'one_way' },
        { giverId: P1, excludedId: P4, direction: 'one_way' },
      ],
    });

    expect(result).toEqual({
      status: 'infeasible',
      result: {
        feasible: false,
        participantCount: 4,
        maxMatchingSize: 3,
        code: 'INFEASIBLE',
        reason: `Participant "${P1}" has no allowed recipients remaining due to exclusions.`,
        bottleneck: { giverIds: [P1], allowedReceiverIds: [] },
      },
    });
    expect(fake.deletes).toHaveLength(0);
    expect(fake.inserts).toHaveLength(0);
    expect(fake.updates).toHaveLength(0);
    expect(drawMocks.generateAssignments).not.toHaveBeenCalled();

    const threeDrawers = createExclusionStoreFakeDb({
      groupRows: [{ status: 'open', type: 'draw' }],
      activeRows: [P1, P2, P3].map((id) => ({ id })),
    });
    const tooSmall = await createDrizzleExclusionStore(threeDrawers.db).replaceExclusions(
      GROUP_A,
      OWNER_ID,
      {
        excludeMode: 'manual',
        rules: [{ giverId: P1, excludedId: P2, direction: 'mutual' }],
      },
    );
    expect(tooSmall.status).toBe('infeasible');
    if (tooSmall.status === 'infeasible') {
      expect(tooSmall.result.code).toBe('EXCLUSIONS_NOT_ALLOWED_FOR_GROUP_SIZE');
    }
    expect(threeDrawers.deletes).toHaveLength(0);
    expect(threeDrawers.inserts).toHaveLength(0);
    expect(threeDrawers.updates).toHaveLength(0);
  });

  it('propagates fake transaction errors without claiming live rollback verification', async () => {
    const failure = new Error('forced exclusion transaction failure');
    const fake = createExclusionStoreFakeDb({ failOnFirstSelect: failure });
    const store = createDrizzleExclusionStore(fake.db);

    // This fake throws inside the transaction callback before any write. It verifies
    // wrapper entry and error propagation, not PostgreSQL rollback or row locking.
    await expect(
      store.replaceExclusions(GROUP_A, OWNER_ID, {
        excludeMode: 'manual',
        rules: [],
      }),
    ).rejects.toBe(failure);
    expect(fake.getTransactionCount()).toBe(1);
  });
});
