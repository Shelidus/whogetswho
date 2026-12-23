import { describe, expect, it } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import { createExclusionApiHandlers } from '@/lib/exclusions/api';
import { createDrizzleExclusionStore } from '@/lib/exclusions/drizzle-store';
import { getExclusions } from '@/lib/exclusions/service';
import { ExclusionServiceError, type ExclusionStore } from '@/lib/exclusions/types';
import type { RateLimitStore } from '@/lib/auth/rate-limit';
import type { SessionUser } from '@/lib/auth/session';
import { exclusions, groups } from '@/lib/db/schema';

const OWNER_ID = '10000000-0000-4000-8000-000000000001';
const OTHER_OWNER_ID = '10000000-0000-4000-8000-000000000002';
const GROUP_A = '20000000-0000-4000-8000-000000000001';
const GROUP_B = '20000000-0000-4000-8000-000000000002';
const P1 = '30000000-0000-4000-8000-000000000001';
const P2 = '30000000-0000-4000-8000-000000000002';
const P3 = '30000000-0000-4000-8000-000000000003';
const P4 = '30000000-0000-4000-8000-000000000004';
const APP_ORIGIN = 'https://planner.example.test';

const noopRateLimitStore: RateLimitStore = {
  async increment() {
    return { count: 1, windowResetAt: new Date(Date.now() + 60_000) };
  },
  async releaseOne() {},
};

function makeUser(): SessionUser {
  return {
    id: OWNER_ID,
    email: 'organiser@example.com',
    displayName: 'Organiser',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
  };
}

function makeRequest(url: string) {
  return new Request(url, { method: 'GET' });
}

function createMemoryStore() {
  const groupsById = new Map<
    string,
    { organiserUserId: string; excludeMode: 'none' | 'manual' | 'previous_draw' }
  >();
  const rulesByGroup = new Map<
    string,
    Array<{ giverId: string; excludedId: string; direction: 'mutual' | 'one_way' }>
  >();
  let replaceCalls = 0;
  const store: ExclusionStore = {
    async getExclusions(groupId, organiserUserId) {
      const group = groupsById.get(groupId);
      if (!group || group.organiserUserId !== organiserUserId) {
        return { status: 'group_not_found' };
      }
      return {
        status: 'found',
        excludeMode: group.excludeMode,
        rules: rulesByGroup.get(groupId) ?? [],
      };
    },
    async replaceExclusions() {
      replaceCalls += 1;
      return { status: 'group_not_found' };
    },
  };
  return {
    store,
    groupsById,
    rulesByGroup,
    getReplaceCalls: () => replaceCalls,
  };
}

function makeHandlers(
  store: ExclusionStore,
  options: {
    user?: SessionUser | null;
    authenticate?: (request: Request) => Promise<SessionUser | null>;
  } = {},
) {
  const user = options.user === undefined ? makeUser() : options.user;
  return createExclusionApiHandlers({
    store,
    appOrigin: APP_ORIGIN,
    authenticate: options.authenticate ?? (async () => user),
    rateLimitStore: noopRateLimitStore,
  });
}

describe('GET /api/groups/:groupId/exclusions', () => {
  it('returns the owned group excludeMode and manual rules with no-store headers', async () => {
    const memory = createMemoryStore();
    memory.groupsById.set(GROUP_A, { organiserUserId: OWNER_ID, excludeMode: 'manual' });
    memory.rulesByGroup.set(GROUP_A, [
      { giverId: P1, excludedId: P2, direction: 'mutual' },
      { giverId: P3, excludedId: P4, direction: 'one_way' },
    ]);
    const handlers = makeHandlers(memory.store);

    const response = await handlers.get(
      makeRequest(`${APP_ORIGIN}/api/groups/${GROUP_A}/exclusions`),
      GROUP_A,
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(body).toEqual({
      excludeMode: 'manual',
      rules: [
        { giverId: P1, excludedId: P2, direction: 'mutual' },
        { giverId: P3, excludedId: P4, direction: 'one_way' },
      ],
    });
    expect(JSON.stringify(body)).not.toContain('assignments');
    expect(memory.getReplaceCalls()).toBe(0);
  });

  it('requires authentication, validates group IDs, and returns generic 404 for foreign groups', async () => {
    const memory = createMemoryStore();
    memory.groupsById.set(GROUP_B, { organiserUserId: OTHER_OWNER_ID, excludeMode: 'none' });

    const unauthenticated = await makeHandlers(memory.store, { user: null }).get(
      makeRequest(`${APP_ORIGIN}/api/groups/${GROUP_A}/exclusions`),
      GROUP_A,
    );
    expect(unauthenticated.status).toBe(401);
    expect(unauthenticated.headers.get('cache-control')).toBe('private, no-store');
    expect((await unauthenticated.json()).error.code).toBe('UNAUTHENTICATED');

    const handlers = makeHandlers(memory.store);
    const invalid = await handlers.get(
      makeRequest(`${APP_ORIGIN}/api/groups/not-a-uuid/exclusions`),
      'not-a-uuid',
    );
    expect(invalid.status).toBe(400);
    expect(invalid.headers.get('cache-control')).toBe('private, no-store');
    expect((await invalid.json()).error.code).toBe('INVALID_GROUP_ID');

    const foreign = await handlers.get(
      makeRequest(`${APP_ORIGIN}/api/groups/${GROUP_B}/exclusions`),
      GROUP_B,
    );
    expect(foreign.status).toBe(404);
    expect(foreign.headers.get('cache-control')).toBe('private, no-store');
    const foreignBody = await foreign.json();
    expect(foreignBody).toEqual({
      error: { code: 'GROUP_NOT_FOUND', message: 'Group not found.' },
    });
    expect(JSON.stringify(foreignBody)).not.toContain(OTHER_OWNER_ID);
  });

  it('passes through malformed cookie behavior: authenticate rejection/signed-out cannot read rules', async () => {
    const memory = createMemoryStore();
    memory.groupsById.set(GROUP_A, { organiserUserId: OWNER_ID, excludeMode: 'none' });

    const handlers = makeHandlers(memory.store, {
      authenticate: async () => null,
    });
    const response = await handlers.get(
      makeRequest(`${APP_ORIGIN}/api/groups/${GROUP_A}/exclusions`),
      GROUP_A,
    );
    expect(response.status).toBe(401);
  });

  it('returns a generic 500 without leaking store details', async () => {
    const store: ExclusionStore = {
      async getExclusions() {
        throw new Error('relation "exclusions" contains secret detail');
      },
      async replaceExclusions() {
        return { status: 'group_not_found' };
      },
    };
    const response = await makeHandlers(store).get(
      makeRequest(`${APP_ORIGIN}/api/groups/${GROUP_A}/exclusions`),
      GROUP_A,
    );
    expect(response.status).toBe(500);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    const body = await response.json();
    expect(body).toEqual({
      error: { code: 'INTERNAL_ERROR', message: 'The request could not be completed.' },
    });
    expect(JSON.stringify(body)).not.toContain('secret detail');
  });
});

describe('getExclusions service', () => {
  it('maps group_not_found to GROUP_NOT_FOUND and returns snapshots unchanged', async () => {
    const memory = createMemoryStore();
    memory.groupsById.set(GROUP_A, { organiserUserId: OWNER_ID, excludeMode: 'none' });
    await expect(getExclusions(memory.store, GROUP_A, OWNER_ID)).resolves.toEqual({
      excludeMode: 'none',
      rules: [],
    });
    await expect(getExclusions(memory.store, GROUP_A, OTHER_OWNER_ID)).rejects.toMatchObject({
      name: 'ExclusionServiceError',
      code: 'GROUP_NOT_FOUND',
    });
    await expect(
      getExclusions(memory.store, GROUP_A, OTHER_OWNER_ID),
    ).rejects.toBeInstanceOf(ExclusionServiceError);
  });
});

function createGetStoreFakeDb(options: {
  groupRows?: Array<{ excludeMode: 'none' | 'manual' | 'previous_draw' }>;
  exclusionRows?: Array<{ giverId: string; excludedReceiverId: string }>;
}) {
  const dialect = new PgDialect();
  const selects: Array<{
    table: unknown;
    selection: unknown;
    condition: unknown;
    orderBy: unknown[];
  }> = [];

  const db = {
    select(selection?: unknown) {
      return {
        from(table: unknown) {
          const record = { table, selection, condition: null as unknown, orderBy: [] as unknown[] };
          selects.push(record);
          const chain = {
            where(condition: unknown) {
              record.condition = condition;
              return chain;
            },
            limit() {
              return chain;
            },
            orderBy(...args: unknown[]) {
              record.orderBy = args;
              return chain;
            },
            then(
              onFulfilled: (value: unknown) => unknown,
              onRejected?: (reason: unknown) => unknown,
            ) {
              const source =
                table === groups ? (options.groupRows ?? []) : (options.exclusionRows ?? []);
              const projected = source.map((row) => {
                if (!selection || typeof selection !== 'object') return { ...row };
                const out: Record<string, unknown> = {};
                for (const key of Object.keys(selection as Record<string, unknown>)) {
                  out[key] = (row as Record<string, unknown>)[key];
                }
                return out;
              });
              return Promise.resolve(projected).then(onFulfilled, onRejected);
            },
          };
          return chain;
        },
      };
    },
  };

  return {
    db: db as unknown as Parameters<typeof createDrizzleExclusionStore>[0],
    selects,
    dialect,
  };
}

describe('Drizzle exclusion GET store', () => {
  it('reads owned group mode then only manual exclusion rows without touching assignments', async () => {
    const fake = createGetStoreFakeDb({
      groupRows: [{ excludeMode: 'manual' }],
      exclusionRows: [
        { giverId: P1, excludedReceiverId: P2 },
        { giverId: P2, excludedReceiverId: P1 },
        { giverId: P3, excludedReceiverId: P4 },
      ],
    });
    const store = createDrizzleExclusionStore(fake.db);

    const result = await store.getExclusions(GROUP_A, OWNER_ID);

    expect(result).toEqual({
      status: 'found',
      excludeMode: 'manual',
      rules: [
        { giverId: P1, excludedId: P2, direction: 'mutual' },
        { giverId: P3, excludedId: P4, direction: 'one_way' },
      ],
    });
    expect(fake.selects).toHaveLength(2);
    expect(fake.selects[0]?.table).toBe(groups);
    expect(fake.selects[1]?.table).toBe(exclusions);
    const groupSql = fake.dialect.sqlToQuery(fake.selects[0]!.condition as SQL);
    expect(groupSql.sql).toContain('"groups"."id" =');
    expect(groupSql.sql).toContain('"groups"."organiser_user_id" =');
    expect(groupSql.params).toEqual([GROUP_A, OWNER_ID]);

    const ruleSql = fake.dialect.sqlToQuery(fake.selects[1]!.condition as SQL);
    expect(ruleSql.sql).toContain('"exclusions"."group_id" =');
    expect(ruleSql.sql).toContain('"exclusions"."source" =');
    expect(ruleSql.params).toEqual([GROUP_A, 'manual']);
    expect(fake.selects.some((entry) => String(entry.table).includes('assignments'))).toBe(false);
  });

  it('returns group_not_found without querying exclusions for foreign or unknown groups', async () => {
    const fake = createGetStoreFakeDb({ groupRows: [], exclusionRows: [] });
    const store = createDrizzleExclusionStore(fake.db);

    await expect(store.getExclusions(GROUP_B, OWNER_ID)).resolves.toEqual({
      status: 'group_not_found',
    });
    expect(fake.selects).toHaveLength(1);
  });
});
