import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import { assignments, exclusions, giftReservations, groups, participants } from '@/lib/db/schema';
import { createDrizzleGroupDrawStore } from '@/lib/groups/draw-drizzle-store';

const drawMocks = vi.hoisted(() => ({ generateAssignments: vi.fn() }));
vi.mock('@/lib/matching/draw', () => drawMocks);

const OWNER_ID = '10000000-0000-4000-8000-000000000001';
const GROUP_ID = '20000000-0000-4000-8000-000000000001';
const P1 = '30000000-0000-4000-8000-000000000001';
const P2 = '30000000-0000-4000-8000-000000000002';
const P3 = '30000000-0000-4000-8000-000000000003';
const P4 = '30000000-0000-4000-8000-000000000004';
const P5 = '30000000-0000-4000-8000-000000000005';
const NOW = new Date('2026-12-23T12:00:00.000Z');

const dialect = new PgDialect();

function compile(condition: unknown) {
  return dialect.sqlToQuery(condition as SQL);
}

type RecordRow = Record<string, unknown>;

interface FakeDbOptions {
  groupRows?: RecordRow[];
  activeRows?: RecordRow[];
  exclusionRows?: RecordRow[];
  assignmentRows?: RecordRow[];
  failOn?: (op: string) => boolean;
}

function createDrawStoreFakeDb(options: FakeDbOptions = {}) {
  const ops: string[] = [];
  const selectTables: unknown[] = [];
  const selectConditions: Array<{ table: unknown; condition: unknown }> = [];
  const orderByArgs: unknown[][] = [];
  const locks: Array<{ table: unknown; lock: unknown }> = [];
  const deletes: Array<{ table: unknown; condition: unknown }> = [];
  const inserts: Array<{ table: unknown; values: RecordRow[] }> = [];
  const updates: Array<{ table: unknown; values: RecordRow; condition: unknown }> = [];
  let transactionCount = 0;

  const committed = {
    groups: (options.groupRows ?? []).map((row) => ({ ...row })),
    participants: (options.activeRows ?? []).map((row) => ({ ...row })),
    assignments: (options.assignmentRows ?? []).map((row) => ({ ...row })),
  };

  function projectRow(row: RecordRow, selection?: unknown) {
    if (!selection || typeof selection !== 'object') return { ...row };
    const projected: RecordRow = {};
    for (const key of Object.keys(selection as Record<string, unknown>)) {
      projected[key] = row[key];
    }
    return projected;
  }

  function maybeFail(op: string) {
    if (options.failOn?.(op)) {
      throw new Error('simulated database failure: sensitive detail');
    }
  }

  const db = {
    async transaction<T>(callback: (tx: unknown) => Promise<T>): Promise<T> {
      transactionCount += 1;
      const staged = {
        groups: committed.groups.map((row) => ({ ...row })),
        participants: committed.participants.map((row) => ({ ...row })),
        assignments: committed.assignments.map((row) => ({ ...row })),
      };

      const tx = {
        select(selection?: unknown) {
          let table: unknown;
          const chain = {
            from(nextTable: unknown) {
              table = nextTable;
              selectTables.push(table);
              ops.push(
                table === groups
                  ? 'select:groups'
                  : table === participants
                    ? 'select:participants'
                    : table === exclusions
                      ? 'select:exclusions'
                      : 'select:other',
              );
              return chain;
            },
            innerJoin() {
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
              const source =
                table === groups
                  ? staged.groups
                  : table === participants
                    ? staged.participants
                    : table === exclusions
                      ? (options.exclusionRows ?? [])
                      : [];
              const result = source.map((row) => projectRow(row, selection));
              return Promise.resolve(result).then(onFulfilled, onRejected);
            },
          };
          return chain;
        },
        delete(table: unknown) {
          return {
            async where(condition: unknown) {
              deletes.push({ table, condition });
              const op =
                table === assignments
                  ? 'delete:assignments'
                  : table === giftReservations
                    ? 'delete:gift_reservations'
                    : 'delete:other';
              ops.push(op);
              maybeFail(op);
              if (table === assignments) {
                staged.assignments.length = 0;
              }
            },
          };
        },
        insert(table: unknown) {
          return {
            async values(value: unknown) {
              const valuesArray = (Array.isArray(value) ? value : [value]) as RecordRow[];
              const op =
                table === assignments ? `insert:assignments:${valuesArray.length}` : 'insert:other';
              ops.push(op);
              inserts.push({ table, values: valuesArray });
              maybeFail(op);
              if (table === assignments) {
                staged.assignments.push(...valuesArray.map((row) => ({ ...row })));
              }
            },
          };
        },
        update(table: unknown) {
          return {
            set(values: RecordRow) {
              return {
                async where(condition: unknown) {
                  const op =
                    table === groups
                      ? 'update:groups'
                      : table === participants
                        ? 'update:participants'
                        : 'update:other';
                  ops.push(op);
                  updates.push({ table, values, condition });
                  maybeFail(op);
                  if (table === groups) {
                    staged.groups = staged.groups.map((row) => ({ ...row, ...values }));
                  } else if (table === participants) {
                    staged.participants = staged.participants.map((row) => ({
                      ...row,
                      ...values,
                    }));
                  }
                },
              };
            },
          };
        },
      };

      try {
        const result = await callback(tx);
        committed.groups.splice(0, committed.groups.length, ...staged.groups);
        committed.participants.splice(0, committed.participants.length, ...staged.participants);
        committed.assignments.splice(0, committed.assignments.length, ...staged.assignments);
        return result;
      } catch (error) {
        // Fake rollback wrapper: staged changes are discarded. This does not
        // prove live PostgreSQL rollback or row-lock behavior.
        throw error;
      }
    },
  };

  return {
    db: db as unknown as Parameters<typeof createDrizzleGroupDrawStore>[0],
    ops,
    selectTables,
    selectConditions,
    orderByArgs,
    locks,
    deletes,
    inserts,
    updates,
    committed,
    getTransactionCount: () => transactionCount,
  };
}

function activeRows() {
  return [P1, P2, P3, P4].map((id) => ({ id, participatesInDraw: true }));
}

function cyclicAssignments(participantIds: readonly string[]) {
  return participantIds.map((giverId, index) => ({
    giverId,
    receiverId: participantIds[(index + 1) % participantIds.length]!,
  }));
}

describe('Drizzle group draw store', () => {
  beforeEach(() => {
    drawMocks.generateAssignments.mockReset();
    drawMocks.generateAssignments.mockImplementation(
      (input: { participantIds: readonly string[] }) => ({
        assignments: cyclicAssignments(input.participantIds),
        samplingMethod: 'uniform_rejection',
        attemptsUsed: 1,
        hasTwoCycles: false,
      }),
    );
  });

  it('draws once inside a transaction after locking the owned group and checking feasibility first', async () => {
    const fake = createDrawStoreFakeDb({
      groupRows: [{ id: GROUP_ID, type: 'draw', status: 'open', drawRound: 1 }],
      activeRows: activeRows(),
      exclusionRows: [
        { giverId: P1, excludedReceiverId: P2 },
        { giverId: P2, excludedReceiverId: P1 },
        { giverId: P1, excludedReceiverId: P5 },
      ],
    });
    const store = createDrizzleGroupDrawStore(fake.db);
    drawMocks.generateAssignments.mockReturnValueOnce({
      assignments: [
        { giverId: P1, receiverId: P3 },
        { giverId: P2, receiverId: P4 },
        { giverId: P3, receiverId: P1 },
        { giverId: P4, receiverId: P2 },
      ],
      samplingMethod: 'uniform_rejection',
      attemptsUsed: 1,
      hasTwoCycles: false,
    });

    const result = await store.drawGroup(GROUP_ID, OWNER_ID);

    expect(fake.getTransactionCount()).toBe(1);
    expect(result).toEqual({
      status: 'drawn',
      drawnAt: expect.any(Date),
      count: 4,
    });
    expect(JSON.stringify(result)).not.toContain(P1);
    expect(result).not.toHaveProperty('assignments');

    expect(fake.ops).toEqual([
      'select:groups',
      'lock:update',
      'select:participants',
      'select:exclusions',
      'insert:assignments:4',
      'update:groups',
    ]);
    expect(fake.selectTables).toEqual([groups, participants, exclusions]);
    expect(fake.locks).toEqual([{ table: groups, lock: 'update' }]);

    const groupSelect = compile(fake.selectConditions[0]?.condition);
    expect(groupSelect.sql).toContain('organiser_user_id');
    expect(groupSelect.params).toEqual(expect.arrayContaining([GROUP_ID, OWNER_ID]));

    const activeSelect = compile(fake.selectConditions[1]?.condition);
    expect(activeSelect.sql).toContain('participates_in_draw');
    expect(activeSelect.params).toEqual(expect.arrayContaining([GROUP_ID, true]));
    expect(fake.orderByArgs[0]).toHaveLength(2);
    expect(compile(fake.orderByArgs[0]?.[0]).sql).toContain('created_at');
    expect(compile(fake.orderByArgs[0]?.[1]).sql).toContain('id');

    const exclusionSelect = compile(fake.selectConditions[2]?.condition);
    expect(exclusionSelect.sql).toContain('group_id');
    expect(exclusionSelect.params).toEqual(expect.arrayContaining([GROUP_ID]));

    // Persisted rows are already directed, including both sides of a mutual
    // pair, and rows referencing inactive participants are filtered out.
    expect(drawMocks.generateAssignments).toHaveBeenCalledTimes(1);
    expect(drawMocks.generateAssignments).toHaveBeenCalledWith({
      participantIds: [P1, P2, P3, P4],
      exclusions: [
        { giverId: P1, excludedId: P2, direction: 'one_way' },
        { giverId: P2, excludedId: P1, direction: 'one_way' },
      ],
    });

    expect(fake.inserts).toHaveLength(1);
    expect(fake.inserts[0]?.table).toBe(assignments);
    expect(fake.inserts[0]?.values).toEqual([
      { groupId: GROUP_ID, giverId: P1, receiverId: P3, drawRound: 1 },
      { groupId: GROUP_ID, giverId: P2, receiverId: P4, drawRound: 1 },
      { groupId: GROUP_ID, giverId: P3, receiverId: P1, drawRound: 1 },
      { groupId: GROUP_ID, giverId: P4, receiverId: P2, drawRound: 1 },
    ]);

    expect(result.status).toBe('drawn');
    if (result.status !== 'drawn') throw new Error('Expected a drawn outcome.');
    expect(fake.updates).toHaveLength(1);
    expect(fake.updates[0]?.table).toBe(groups);
    expect(fake.updates[0]?.values).toMatchObject({
      status: 'drawn',
      drawnAt: result.drawnAt,
      drawRound: 1,
    });
    expect(fake.updates[0]?.values.updatedAt).toBe(result.drawnAt);
    const groupUpdateCondition = compile(fake.updates[0]?.condition);
    expect(groupUpdateCondition.params).toEqual(expect.arrayContaining([GROUP_ID, OWNER_ID]));

    expect(fake.deletes).toHaveLength(0);
    expect(fake.committed.assignments).toHaveLength(4);
    expect(fake.committed.groups[0]).toMatchObject({
      status: 'drawn',
      drawRound: 1,
      drawnAt: result.drawnAt,
      updatedAt: result.drawnAt,
    });
  });

  it.each(['draft', 'open'] as const)(
    'allows an initial draw for an owned %s draw group',
    async (status) => {
      const fake = createDrawStoreFakeDb({
        groupRows: [{ id: GROUP_ID, type: 'draw', status, drawRound: 1 }],
        activeRows: activeRows(),
      });
      const store = createDrizzleGroupDrawStore(fake.db);

      const result = await store.drawGroup(GROUP_ID, OWNER_ID);
      expect(result.status).toBe('drawn');
    },
  );

  it('redraws atomically: increments round, replaces all assignments, refreshes drawnAt, and clears revealedAt', async () => {
    const fake = createDrawStoreFakeDb({
      groupRows: [{ id: GROUP_ID, type: 'draw', status: 'drawn', drawRound: 1 }],
      activeRows: activeRows().map((row) => ({ ...row, revealedAt: NOW })),
      exclusionRows: [{ giverId: P1, excludedReceiverId: P2 }],
      assignmentRows: [
        { groupId: GROUP_ID, giverId: P2, receiverId: P1, drawRound: 1 },
        { groupId: GROUP_ID, giverId: P1, receiverId: P2, drawRound: 1 },
      ],
    });
    const store = createDrizzleGroupDrawStore(fake.db);

    const result = await store.redrawGroup(GROUP_ID, OWNER_ID);

    expect(fake.getTransactionCount()).toBe(1);
    expect(result).toEqual({ status: 'drawn', drawRound: 2 });
    expect(result).not.toHaveProperty('assignments');
    expect(JSON.stringify(result)).not.toContain(P1);

    const redrawGroupSelect = compile(fake.selectConditions[0]?.condition);
    expect(redrawGroupSelect.sql).toContain('organiser_user_id');
    expect(redrawGroupSelect.params).toEqual(expect.arrayContaining([GROUP_ID, OWNER_ID]));

    expect(fake.ops).toEqual([
      'select:groups',
      'lock:update',
      'select:participants',
      'select:exclusions',
      'delete:assignments',
      'select:other',
      'delete:gift_reservations',
      'insert:assignments:4',
      'update:groups',
      'update:participants',
    ]);
    expect(fake.locks).toEqual([{ table: groups, lock: 'update' }]);

    expect(drawMocks.generateAssignments).toHaveBeenCalledWith({
      participantIds: [P1, P2, P3, P4],
      exclusions: [{ giverId: P1, excludedId: P2, direction: 'one_way' }],
    });

    expect(fake.deletes).toHaveLength(2);
    expect(fake.deletes[0]?.table).toBe(assignments);
    const deleteCondition = compile(fake.deletes[0]?.condition);
    expect(deleteCondition.sql).toContain('group_id');
    expect(deleteCondition.params).toEqual(expect.arrayContaining([GROUP_ID]));

    expect(fake.inserts[0]?.values).toHaveLength(4);
    expect(fake.inserts[0]?.values.every((row) => row.drawRound === 2)).toBe(true);
    expect(fake.inserts[0]?.values.every((row) => row.groupId === GROUP_ID)).toBe(true);

    expect(fake.updates.map((update) => update.table)).toEqual([groups, participants]);
    expect(fake.updates[0]?.values).toMatchObject({
      status: 'drawn',
      drawRound: 2,
    });
    expect(fake.updates[0]?.values.drawnAt).toBeInstanceOf(Date);
    expect(fake.updates[0]?.values.updatedAt).toBe(fake.updates[0]?.values.drawnAt);
    expect(fake.updates[1]?.values).toEqual({ revealedAt: null });
    const participantUpdateCondition = compile(fake.updates[1]?.condition);
    expect(participantUpdateCondition.sql).toContain('group_id');
    expect(participantUpdateCondition.params).toEqual(expect.arrayContaining([GROUP_ID]));

    expect(fake.committed.assignments).toHaveLength(4);
    expect(fake.committed.assignments.every((row) => row.drawRound === 2)).toBe(true);
    expect(fake.committed.groups[0]).toMatchObject({
      status: 'drawn',
      drawRound: 2,
      drawnAt: fake.updates[0]?.values.drawnAt,
    });
    expect(fake.committed.participants.every((row) => row.revealedAt === null)).toBe(true);
  });

  it.each([
    ['missing group', [], 'group_not_found'],
    [
      'wishlist-only group',
      [{ type: 'wishlist_only', status: 'open', drawRound: 1 }],
      'group_invalid_settings',
    ],
    ['drawn group', [{ type: 'draw', status: 'drawn', drawRound: 1 }], 'group_already_drawn'],
    ['archived group', [{ type: 'draw', status: 'archived', drawRound: 1 }], 'group_not_editable'],
  ] as const)(
    'returns %s draw outcome without generation or writes',
    async (_label, groupRows, expected) => {
      const fake = createDrawStoreFakeDb({
        groupRows: groupRows.map((row) => ({ id: GROUP_ID, ...row })),
        activeRows: activeRows(),
      });
      const store = createDrizzleGroupDrawStore(fake.db);

      const result = await store.drawGroup(GROUP_ID, OWNER_ID);

      expect(result).toEqual({ status: expected });
      expect(fake.selectTables).toEqual([groups]);
      expect(fake.ops).toEqual(['select:groups', 'lock:update']);
      expect(drawMocks.generateAssignments).not.toHaveBeenCalled();
      expect(fake.deletes).toHaveLength(0);
      expect(fake.inserts).toHaveLength(0);
      expect(fake.updates).toHaveLength(0);
    },
  );

  it.each([
    ['missing group', [], 'group_not_found'],
    [
      'wishlist-only group',
      [{ type: 'wishlist_only', status: 'drawn', drawRound: 1 }],
      'group_invalid_settings',
    ],
    ['draft group', [{ type: 'draw', status: 'draft', drawRound: 1 }], 'group_not_drawn'],
    ['open group', [{ type: 'draw', status: 'open', drawRound: 1 }], 'group_not_drawn'],
    ['archived group', [{ type: 'draw', status: 'archived', drawRound: 1 }], 'group_not_editable'],
  ] as const)(
    'returns %s redraw outcome without generation or writes',
    async (_label, groupRows, expected) => {
      const fake = createDrawStoreFakeDb({
        groupRows: groupRows.map((row) => ({ id: GROUP_ID, ...row })),
        activeRows: activeRows(),
      });
      const store = createDrizzleGroupDrawStore(fake.db);

      const result = await store.redrawGroup(GROUP_ID, OWNER_ID);

      expect(result).toEqual({ status: expected });
      expect(fake.selectTables).toEqual([groups]);
      expect(fake.ops).toEqual(['select:groups', 'lock:update']);
      expect(drawMocks.generateAssignments).not.toHaveBeenCalled();
      expect(fake.deletes).toHaveLength(0);
      expect(fake.inserts).toHaveLength(0);
      expect(fake.updates).toHaveLength(0);
    },
  );

  it('returns infeasible diagnostics before generation or writes when there are too few active drawers', async () => {
    const fake = createDrawStoreFakeDb({
      groupRows: [{ id: GROUP_ID, type: 'draw', status: 'open', drawRound: 1 }],
      activeRows: [P1, P2].map((id) => ({ id, participatesInDraw: true })),
    });
    const store = createDrizzleGroupDrawStore(fake.db);

    const result = await store.drawGroup(GROUP_ID, OWNER_ID);

    expect(result).toMatchObject({
      status: 'infeasible',
      result: { feasible: false, code: 'GROUP_TOO_SMALL' },
    });
    expect(drawMocks.generateAssignments).not.toHaveBeenCalled();
    expect(fake.deletes).toHaveLength(0);
    expect(fake.inserts).toHaveLength(0);
    expect(fake.updates).toHaveLength(0);
    expect(fake.committed.groups[0]?.status).toBe('open');
    expect(fake.committed.assignments).toEqual([]);
  });

  it('leaves old assignments and reveal state untouched when redraw feasibility fails', async () => {
    const oldAssignments = [
      { groupId: GROUP_ID, giverId: P1, receiverId: P2, drawRound: 1 },
      { groupId: GROUP_ID, giverId: P2, receiverId: P1, drawRound: 1 },
    ];
    const revealedAt = new Date('2026-12-23T10:00:00.000Z');
    const fake = createDrawStoreFakeDb({
      groupRows: [{ id: GROUP_ID, type: 'draw', status: 'drawn', drawRound: 1 }],
      activeRows: activeRows().map((row) => ({ ...row, revealedAt })),
      exclusionRows: [
        { giverId: P1, excludedReceiverId: P2 },
        { giverId: P1, excludedReceiverId: P3 },
        { giverId: P1, excludedReceiverId: P4 },
      ],
      assignmentRows: oldAssignments,
    });
    const store = createDrizzleGroupDrawStore(fake.db);

    const result = await store.redrawGroup(GROUP_ID, OWNER_ID);

    expect(result).toMatchObject({
      status: 'infeasible',
      result: { feasible: false, code: 'INFEASIBLE' },
    });
    expect(drawMocks.generateAssignments).not.toHaveBeenCalled();
    expect(fake.deletes).toHaveLength(0);
    expect(fake.inserts).toHaveLength(0);
    expect(fake.updates).toHaveLength(0);
    expect(fake.committed.assignments).toEqual(oldAssignments);
    expect(fake.committed.participants.every((row) => row.revealedAt === revealedAt)).toBe(true);
    expect(fake.committed.groups[0]).toMatchObject({ status: 'drawn', drawRound: 1 });
  });

  it('propagates generation failures before any destructive redraw write', async () => {
    const oldAssignments = [{ groupId: GROUP_ID, giverId: P1, receiverId: P2, drawRound: 1 }];
    const revealedAt = new Date('2026-12-23T10:00:00.000Z');
    const fake = createDrawStoreFakeDb({
      groupRows: [{ id: GROUP_ID, type: 'draw', status: 'drawn', drawRound: 1 }],
      activeRows: activeRows().map((row) => ({ ...row, revealedAt })),
      assignmentRows: oldAssignments,
    });
    drawMocks.generateAssignments.mockImplementationOnce(() => {
      throw new Error('sensitive assignment generation detail');
    });
    const store = createDrizzleGroupDrawStore(fake.db);

    await expect(store.redrawGroup(GROUP_ID, OWNER_ID)).rejects.toThrow(
      'sensitive assignment generation detail',
    );

    expect(fake.getTransactionCount()).toBe(1);
    expect(fake.deletes).toHaveLength(0);
    expect(fake.inserts).toHaveLength(0);
    expect(fake.updates).toHaveLength(0);
    expect(fake.committed.assignments).toEqual(oldAssignments);
    expect(fake.committed.participants.every((row) => row.revealedAt === revealedAt)).toBe(true);
    expect(fake.committed.groups[0]).toMatchObject({ status: 'drawn', drawRound: 1 });
  });

  it('propagates a post-insert draw update failure and leaves the fake committed state rolled back', async () => {
    const fake = createDrawStoreFakeDb({
      groupRows: [{ id: GROUP_ID, type: 'draw', status: 'open', drawRound: 1 }],
      activeRows: activeRows(),
      failOn: (op) => op === 'update:groups',
    });
    const store = createDrizzleGroupDrawStore(fake.db);

    await expect(store.drawGroup(GROUP_ID, OWNER_ID)).rejects.toThrow(
      'simulated database failure: sensitive detail',
    );

    expect(fake.ops).toEqual([
      'select:groups',
      'lock:update',
      'select:participants',
      'select:exclusions',
      'insert:assignments:4',
      'update:groups',
    ]);
    // Fake rollback wrapper only; live PostgreSQL rollback remains unverified.
    expect(fake.committed.assignments).toEqual([]);
    expect(fake.committed.groups[0]).toMatchObject({ status: 'open', drawRound: 1 });
  });

  it('rejects incomplete generated assignments before writing and without exposing IDs', async () => {
    const fake = createDrawStoreFakeDb({
      groupRows: [{ id: GROUP_ID, type: 'draw', status: 'open', drawRound: 1 }],
      activeRows: activeRows(),
    });
    drawMocks.generateAssignments.mockReturnValueOnce({
      assignments: [{ giverId: P1, receiverId: P2 }],
      samplingMethod: 'uniform_rejection',
      attemptsUsed: 1,
      hasTwoCycles: false,
    });
    const store = createDrizzleGroupDrawStore(fake.db);

    await expect(store.drawGroup(GROUP_ID, OWNER_ID)).rejects.toThrow(
      'Generated assignments are incomplete.',
    );

    expect(fake.inserts).toHaveLength(0);
    expect(fake.updates).toHaveLength(0);
    expect(fake.committed.assignments).toEqual([]);
    expect(fake.committed.groups[0]?.status).toBe('open');
  });

  it('propagates a post-delete write failure and leaves the fake committed state rolled back', async () => {
    const oldAssignments = [{ groupId: GROUP_ID, giverId: P1, receiverId: P2, drawRound: 1 }];
    const revealedAt = new Date('2026-12-23T10:00:00.000Z');
    const fake = createDrawStoreFakeDb({
      groupRows: [{ id: GROUP_ID, type: 'draw', status: 'drawn', drawRound: 1 }],
      activeRows: activeRows().map((row) => ({ ...row, revealedAt })),
      assignmentRows: oldAssignments,
      failOn: (op) => op.startsWith('insert:assignments:'),
    });
    const store = createDrizzleGroupDrawStore(fake.db);

    await expect(store.redrawGroup(GROUP_ID, OWNER_ID)).rejects.toThrow(
      'simulated database failure: sensitive detail',
    );

    expect(fake.ops).toEqual([
      'select:groups',
      'lock:update',
      'select:participants',
      'select:exclusions',
      'delete:assignments',
      'select:other',
      'delete:gift_reservations',
      'insert:assignments:4',
    ]);
    // Fake rollback wrapper only; live PostgreSQL rollback remains unverified.
    expect(fake.committed.assignments).toEqual(oldAssignments);
    expect(fake.committed.participants.every((row) => row.revealedAt === revealedAt)).toBe(true);
    expect(fake.committed.groups[0]).toMatchObject({ status: 'drawn', drawRound: 1 });
  });
});
