import { describe, expect, it } from 'vitest';
import { exclusions, groups, participants } from '@/lib/db/schema';
import { createDrizzleGroupCompletionStore } from '@/lib/groups/completion-drizzle-store';
import type { GroupCompletionData } from '@/lib/groups/completion-types';

const OWNER_ID = '10000000-0000-4000-8000-000000000001';
const GROUP_ID = '20000000-0000-4000-8000-000000000001';
const P1 = '30000000-0000-4000-8000-000000000001';
const P2 = '30000000-0000-4000-8000-000000000002';
const P3 = '30000000-0000-4000-8000-000000000003';
const NOW = new Date('2026-12-22T12:00:00.000Z');

interface RecordedInsert {
  table: unknown;
  values: Array<Record<string, unknown>>;
  op: string;
}

function makeExclusionRows(count: number) {
  return Array.from({ length: count }, (_, index) => {
    const suffix = String(index + 1).padStart(12, '0');
    return {
      giverId: `40000000-0000-4000-8000-${suffix}`,
      excludedReceiverId: `50000000-0000-4000-8000-${suffix}`,
    };
  });
}

function createCompletionStoreFakeDb(options: { failOnInsertNumber?: number } = {}) {
  const ops: string[] = [];
  const inserts: RecordedInsert[] = [];
  const committed = {
    groups: [] as Array<Record<string, unknown>>,
    participants: [] as Array<Record<string, unknown>>,
    exclusions: [] as Array<Record<string, unknown>>,
  };
  let transactionCount = 0;
  let insertOperationCount = 0;
  let participantSequence = 0;

  function projectRow(row: Record<string, unknown>, selection?: unknown) {
    if (!selection || typeof selection !== 'object') return { ...row };
    const projected: Record<string, unknown> = {};
    for (const key of Object.keys(selection as Record<string, unknown>)) {
      projected[key] = row[key];
    }
    return projected;
  }

  const db = {
    async transaction<T>(callback: (tx: unknown) => Promise<T>): Promise<T> {
      transactionCount += 1;
      const staged = {
        groups: [] as Array<Record<string, unknown>>,
        participants: [] as Array<Record<string, unknown>>,
        exclusions: [] as Array<Record<string, unknown>>,
      };

      const tx = {
        insert(table: unknown) {
          return {
            values(value: unknown) {
              const valuesArray = (Array.isArray(value) ? value : [value]) as Array<
                Record<string, unknown>
              >;
              insertOperationCount += 1;

              if (table === groups) {
                const op = 'insert:group';
                ops.push(op);
                if (options.failOnInsertNumber === insertOperationCount) {
                  throw new Error('simulated database failure: sensitive detail');
                }
                const row = {
                  id: GROUP_ID,
                  organiserUserId: valuesArray[0]?.organiserUserId,
                  type: valuesArray[0]?.type,
                  status: valuesArray[0]?.status,
                  title: valuesArray[0]?.title,
                  occasion: valuesArray[0]?.occasion,
                  eventDate: valuesArray[0]?.eventDate,
                  budgetMinor: valuesArray[0]?.budgetMinor,
                  currency: valuesArray[0]?.currency,
                  message: valuesArray[0]?.message,
                  excludeMode: valuesArray[0]?.excludeMode,
                  openJoinTokenHash: null,
                  parentGroupId: null,
                  drawnAt: null,
                  createdAt: NOW,
                  updatedAt: NOW,
                };
                inserts.push({ table, values: valuesArray, op });
                staged.groups.push(row);
                return {
                  returning(selection?: unknown) {
                    return Promise.resolve([projectRow(row, selection)]);
                  },
                };
              }

              if (table === participants) {
                const isSingle = !Array.isArray(value);
                const op = isSingle ? 'insert:organiser' : `insert:others:${valuesArray.length}`;
                ops.push(op);
                if (options.failOnInsertNumber === insertOperationCount) {
                  throw new Error('simulated database failure: sensitive detail');
                }
                const rows = valuesArray.map((inserted) => {
                  participantSequence += 1;
                  return {
                    id: inserted.id,
                    groupId: inserted.groupId,
                    userId: inserted.userId,
                    name: inserted.name,
                    email: inserted.email,
                    participatesInDraw: inserted.participatesInDraw,
                    isOrganiser: inserted.isOrganiser,
                    inviteTokenHash: inserted.inviteTokenHash,
                    inviteStatus: 'pending',
                    revealedAt: null,
                    createdAt: new Date(NOW.getTime() + participantSequence * 1000),
                  };
                });
                inserts.push({ table, values: valuesArray, op });
                staged.participants.push(...rows);
                return {
                  returning(selection?: unknown) {
                    return Promise.resolve(rows.map((row) => projectRow(row, selection)));
                  },
                };
              }

              if (table === exclusions) {
                const op = `insert:exclusions:${valuesArray.length}`;
                ops.push(op);
                if (options.failOnInsertNumber === insertOperationCount) {
                  throw new Error('simulated database failure: sensitive detail');
                }
                const rows = valuesArray.map((inserted) => ({
                  groupId: inserted.groupId,
                  giverId: inserted.giverId,
                  excludedReceiverId: inserted.excludedReceiverId,
                  source: inserted.source,
                }));
                inserts.push({ table, values: valuesArray, op });
                staged.exclusions.push(...rows);
                return {
                  async then(
                    onFulfilled: (value: unknown) => unknown,
                    onRejected?: (reason: unknown) => unknown,
                  ) {
                    return Promise.resolve(undefined).then(onFulfilled, onRejected);
                  },
                };
              }

              throw new Error('Unexpected table insert in fake DB.');
            },
          };
        },
      };

      try {
        const result = await callback(tx);
        committed.groups.push(...staged.groups);
        committed.participants.push(...staged.participants);
        committed.exclusions.push(...staged.exclusions);
        return result;
      } catch (error) {
        // Fake transaction rollback: staged rows are discarded and never committed.
        throw error;
      }
    },
  };

  return {
    db: db as unknown as Parameters<typeof createDrizzleGroupCompletionStore>[0],
    ops,
    inserts,
    committed,
    getTransactionCount: () => transactionCount,
  };
}

function makeCompletionData(overrides: Partial<GroupCompletionData> = {}): GroupCompletionData {
  return {
    type: 'draw',
    title: 'Winter Team Exchange',
    occasion: 'Secret Santa',
    eventDate: '2026-12-25',
    budgetMinor: 200_000,
    currency: 'INR',
    message: 'Bring one thoughtful gift.',
    excludeMode: 'manual',
    participants: [
      {
        clientId: 'organiser',
        id: P1,
        userId: OWNER_ID,
        name: 'Alex',
        email: 'organiser@example.com',
        participatesInDraw: true,
        isOrganiser: true,
        inviteTokenHash: 'a'.repeat(64),
      },
      {
        clientId: 'p1',
        id: P2,
        userId: null,
        name: 'Sam',
        email: 'sam@example.com',
        participatesInDraw: true,
        isOrganiser: false,
        inviteTokenHash: 'b'.repeat(64),
      },
      {
        clientId: 'p2',
        id: P3,
        userId: null,
        name: 'Jordan',
        email: null,
        participatesInDraw: false,
        isOrganiser: false,
        inviteTokenHash: 'c'.repeat(64),
      },
    ],
    exclusions: [],
    ...overrides,
  };
}

describe('Drizzle group completion store', () => {
  it('runs one transaction inserting group, organiser, others, and chunked manual exclusions', async () => {
    // Fake Drizzle transaction/query stubs verify builder calls, ordering,
    // chunking, and error propagation only. Live PostgreSQL rollback,
    // constraints, and concurrency remain unverified.
    const fake = createCompletionStoreFakeDb();
    const store = createDrizzleGroupCompletionStore(fake.db);
    const exclusionRows = makeExclusionRows(2500);

    const result = await store.completeGroup(
      OWNER_ID,
      makeCompletionData({ exclusions: exclusionRows }),
    );

    expect(fake.getTransactionCount()).toBe(1);
    expect(fake.ops).toEqual([
      'insert:group',
      'insert:organiser',
      'insert:others:2',
      'insert:exclusions:1000',
      'insert:exclusions:1000',
      'insert:exclusions:500',
    ]);

    const [groupInsert, organiserInsert, othersInsert, ...exclusionInserts] = fake.inserts;
    expect(groupInsert?.table).toBe(groups);
    expect(groupInsert?.values).toEqual([
      {
        organiserUserId: OWNER_ID,
        type: 'draw',
        status: 'open',
        title: 'Winter Team Exchange',
        occasion: 'Secret Santa',
        eventDate: '2026-12-25',
        budgetMinor: 200_000,
        currency: 'INR',
        message: 'Bring one thoughtful gift.',
        excludeMode: 'manual',
      },
    ]);

    expect(organiserInsert?.table).toBe(participants);
    expect(organiserInsert?.values).toEqual([
      {
        id: P1,
        groupId: GROUP_ID,
        userId: OWNER_ID,
        name: 'Alex',
        email: 'organiser@example.com',
        participatesInDraw: true,
        isOrganiser: true,
        inviteTokenHash: 'a'.repeat(64),
      },
    ]);

    expect(othersInsert?.table).toBe(participants);
    expect(othersInsert?.values).toEqual([
      {
        id: P2,
        groupId: GROUP_ID,
        userId: null,
        name: 'Sam',
        email: 'sam@example.com',
        participatesInDraw: true,
        isOrganiser: false,
        inviteTokenHash: 'b'.repeat(64),
      },
      {
        id: P3,
        groupId: GROUP_ID,
        userId: null,
        name: 'Jordan',
        email: null,
        participatesInDraw: false,
        isOrganiser: false,
        inviteTokenHash: 'c'.repeat(64),
      },
    ]);

    expect(exclusionInserts.map((insert) => insert.table)).toEqual([
      exclusions,
      exclusions,
      exclusions,
    ]);
    expect(exclusionInserts.map((insert) => insert.values.length)).toEqual([1000, 1000, 500]);
    const flattenedExclusions = exclusionInserts.flatMap((insert) => insert.values);
    expect(flattenedExclusions).toHaveLength(exclusionRows.length);
    expect(flattenedExclusions[0]).toEqual({
      groupId: GROUP_ID,
      giverId: exclusionRows[0]?.giverId,
      excludedReceiverId: exclusionRows[0]?.excludedReceiverId,
      source: 'manual',
    });
    expect(flattenedExclusions.at(-1)).toEqual({
      groupId: GROUP_ID,
      giverId: exclusionRows.at(-1)?.giverId,
      excludedReceiverId: exclusionRows.at(-1)?.excludedReceiverId,
      source: 'manual',
    });
    expect(flattenedExclusions.every((row) => row.source === 'manual')).toBe(true);

    expect(fake.committed.groups).toHaveLength(1);
    expect(fake.committed.participants).toHaveLength(3);
    expect(fake.committed.exclusions).toHaveLength(2500);

    expect(result.group).toEqual({
      id: GROUP_ID,
      organiserUserId: OWNER_ID,
      type: 'draw',
      status: 'open',
      title: 'Winter Team Exchange',
      occasion: 'Secret Santa',
      eventDate: '2026-12-25',
      budgetMinor: 200_000,
      currency: 'INR',
      message: 'Bring one thoughtful gift.',
      excludeMode: 'manual',
      drawnAt: null,
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect(result.participants).toEqual([
      {
        id: P1,
        clientId: 'organiser',
        name: 'Alex',
        participatesInDraw: true,
        isOrganiser: true,
        inviteStatus: 'pending',
        createdAt: new Date('2026-12-22T12:00:01.000Z'),
      },
      {
        id: P2,
        clientId: 'p1',
        name: 'Sam',
        participatesInDraw: true,
        isOrganiser: false,
        inviteStatus: 'pending',
        createdAt: new Date('2026-12-22T12:00:02.000Z'),
      },
      {
        id: P3,
        clientId: 'p2',
        name: 'Jordan',
        participatesInDraw: false,
        isOrganiser: false,
        inviteStatus: 'pending',
        createdAt: new Date('2026-12-22T12:00:03.000Z'),
      },
    ]);
  });

  it('skips exclusion inserts when there are no expanded rows', async () => {
    const fake = createCompletionStoreFakeDb();
    const store = createDrizzleGroupCompletionStore(fake.db);

    await store.completeGroup(
      OWNER_ID,
      makeCompletionData({ excludeMode: 'none', exclusions: [] }),
    );

    expect(fake.getTransactionCount()).toBe(1);
    expect(fake.ops).toEqual(['insert:group', 'insert:organiser', 'insert:others:2']);
    expect(fake.inserts.some((insert) => insert.table === exclusions)).toBe(false);
  });

  it('propagates transaction errors and leaves staged rows uncommitted in the fake wrapper', async () => {
    const fake = createCompletionStoreFakeDb({ failOnInsertNumber: 5 });
    const store = createDrizzleGroupCompletionStore(fake.db);

    await expect(
      store.completeGroup(OWNER_ID, makeCompletionData({ exclusions: makeExclusionRows(1200) })),
    ).rejects.toThrow('simulated database failure: sensitive detail');

    expect(fake.getTransactionCount()).toBe(1);
    expect(fake.ops).toEqual([
      'insert:group',
      'insert:organiser',
      'insert:others:2',
      'insert:exclusions:1000',
      'insert:exclusions:200',
    ]);
    expect(fake.inserts).toHaveLength(4);
    expect(fake.committed.groups).toEqual([]);
    expect(fake.committed.participants).toEqual([]);
    expect(fake.committed.exclusions).toEqual([]);
  });
});
