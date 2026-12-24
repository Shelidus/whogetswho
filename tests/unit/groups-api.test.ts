import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createGroupApiHandlers } from '@/lib/groups/api';
import type {
  GroupCreateData,
  GroupListItem,
  GroupParticipantRecord,
  GroupRecord,
  GroupStore,
  GroupUpdateData,
} from '@/lib/groups/types';
import type { SessionUser } from '@/lib/auth/session';

const OWNER_ID = '10000000-0000-4000-8000-000000000001';
const OTHER_OWNER_ID = '10000000-0000-4000-8000-000000000002';
const GROUP_A = '20000000-0000-4000-8000-000000000001';
const GROUP_B = '20000000-0000-4000-8000-000000000002';
const GROUP_C = '20000000-0000-4000-8000-000000000003';
const GROUP_D = '20000000-0000-4000-8000-000000000004';

function makeGroup(
  id: string,
  organiserUserId: string,
  overrides: Partial<GroupRecord> = {},
): GroupRecord {
  const now = new Date('2026-12-20T12:00:00.000Z');
  return {
    id,
    organiserUserId,
    type: 'draw',
    status: 'open',
    title: `Group ${id.slice(-1)}`,
    occasion: 'Secret Santa',
    eventDate: '2026-12-25',
    budgetMinor: 100000,
    currency: 'INR',
    message: null,
    excludeMode: 'none',
    drawnAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function createMemoryGroupStore(initial: GroupRecord[] = []) {
  const groups = new Map(initial.map((group) => [group.id, { ...group }]));
  const participants = new Map<string, GroupParticipantRecord[]>();
  const historyIds = new Set<string>();
  let failCreate = false;
  let lastListParams: { limit: number; offset: number } | null = null;

  const store: GroupStore = {
    async createGroup(organiserUserId, data: GroupCreateData) {
      if (failCreate) throw new Error('database connection detail must not leak');
      const group = makeGroup(randomUUID(), organiserUserId, {
        ...data,
        status: 'open',
        drawnAt: null,
      });
      groups.set(group.id, group);
      return group;
    },
    async listOwnedGroups(organiserUserId, params) {
      lastListParams = params;
      const owned = [...groups.values()]
        .filter((group) => group.organiserUserId === organiserUserId)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id));
      const items: GroupListItem[] = owned
        .slice(params.offset, params.offset + params.limit)
        .map((group) => ({ ...group, participantCount: participants.get(group.id)?.length ?? 0 }));
      return { items, total: owned.length };
    },
    async findOwnedGroup(groupId, organiserUserId) {
      const group = groups.get(groupId);
      return group?.organiserUserId === organiserUserId ? { ...group } : null;
    },
    async listGroupParticipants(groupId) {
      return (participants.get(groupId) ?? []).map((participant) => ({ ...participant }));
    },
    async updateOwnedEditableGroup(groupId, organiserUserId, data: GroupUpdateData) {
      const group = groups.get(groupId);
      if (
        !group ||
        group.organiserUserId !== organiserUserId ||
        (group.status !== 'draft' && group.status !== 'open')
      ) {
        return null;
      }
      const next = { ...group, ...data, updatedAt: new Date() };
      groups.set(groupId, next);
      return { ...next };
    },
    async archiveOwnedGroup(groupId, organiserUserId) {
      const group = groups.get(groupId);
      if (!group || group.organiserUserId !== organiserUserId) return 'not_found';
      if (group.status === 'archived') return 'already_archived';
      groups.set(groupId, { ...group, status: 'archived', updatedAt: new Date() });
      return 'archived';
    },
  };

  return {
    store,
    groups,
    participants,
    historyIds,
    setFailCreate(value: boolean) {
      failCreate = value;
    },
    getLastListParams() {
      return lastListParams;
    },
  };
}

function makeUser(id = OWNER_ID): SessionUser {
  return {
    id,
    email: 'organiser@example.com',
    displayName: 'Organiser',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
  };
}

function makeRequest(
  url: string,
  options: { method?: string; body?: unknown; origin?: string } = {},
) {
  const headers = new Headers();
  if (options.body !== undefined) headers.set('content-type', 'application/json');
  if (options.origin !== undefined) headers.set('origin', options.origin);
  return new Request(url, {
    method: options.method ?? 'GET',
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
}

function makeHandlers(store: GroupStore, user: SessionUser | null = makeUser()) {
  return createGroupApiHandlers({
    store,
    appOrigin: 'https://planner.example.test',
    authenticate: async () => user,
  });
}

describe('group management APIs', () => {
  it('creates a group with session ownership and a safe response', async () => {
    const memory = createMemoryGroupStore();
    const response = await makeHandlers(memory.store).create(
      makeRequest('https://planner.example.test/api/groups', {
        method: 'POST',
        origin: 'https://planner.example.test',
        body: {
          title: 'Family Exchange',
          type: 'draw',
          occasion: 'Diwali',
          eventDate: '2026-11-08',
          budgetMinor: 500000,
          currency: 'inr',
          description: 'Bring one thoughtful gift.',
          excludeMode: 'manual',
        },
      }),
    );
    const body = await response.json();
    expect(response.status).toBe(201);
    expect(body.group.organiserUserId).toBeUndefined();
    expect(body.group.currency).toBe('INR');
    expect(body.group.description).toBe('Bring one thoughtful gift.');
    expect(body.participantCount).toBe(0);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect([...memory.groups.values()][0]?.organiserUserId).toBe(OWNER_ID);

    const injectedOwnership = await makeHandlers(memory.store).create(
      makeRequest('https://planner.example.test/api/groups', {
        method: 'POST',
        origin: 'https://planner.example.test',
        body: {
          title: 'Injected',
          occasion: 'Other',
          organiserUserId: OTHER_OWNER_ID,
        },
      }),
    );
    expect(injectedOwnership.status).toBe(400);
  });

  it('requires authentication and same-origin for group creation', async () => {
    const store = createMemoryGroupStore().store;
    const unauthenticated = await makeHandlers(store, null).create(
      makeRequest('https://planner.example.test/api/groups', {
        method: 'POST',
        origin: 'https://planner.example.test',
        body: { title: 'Family Exchange', occasion: 'Other' },
      }),
    );
    expect(unauthenticated.status).toBe(401);

    const crossOrigin = await makeHandlers(store).create(
      makeRequest('https://planner.example.test/api/groups', {
        method: 'POST',
        origin: 'https://attacker.example',
        body: { title: 'Family Exchange', occasion: 'Other' },
      }),
    );
    expect(crossOrigin.status).toBe(403);

    const unauthenticatedHandlers = makeHandlers(store, null);
    const unauthenticatedOperations = await Promise.all([
      unauthenticatedHandlers.list(makeRequest('https://planner.example.test/api/groups')),
      unauthenticatedHandlers.get(
        makeRequest(`https://planner.example.test/api/groups/${GROUP_A}`),
        GROUP_A,
      ),
      unauthenticatedHandlers.update(
        makeRequest(`https://planner.example.test/api/groups/${GROUP_A}`, {
          method: 'PATCH',
          body: { title: 'Update' },
        }),
        GROUP_A,
      ),
      unauthenticatedHandlers.archive(
        makeRequest(`https://planner.example.test/api/groups/${GROUP_A}/archive`, {
          method: 'POST',
          body: {},
        }),
        GROUP_A,
      ),
    ]);
    expect(unauthenticatedOperations.map((response) => response.status)).toEqual([
      401, 401, 401, 401,
    ]);
  });

  it.each([
    [{ title: '', occasion: 'Other' }, 'title'],
    [{ title: 'Budget', occasion: 'Other', budgetMinor: -1 }, 'budgetMinor'],
    [{ title: 'Budget', occasion: 'Other', budgetMinor: 1.5 }, 'budgetMinor'],
    [{ title: 'Budget', occasion: 'Other', budgetMinor: 5_000_001 }, 'budgetMinor'],
    [
      { title: 'Wish List', occasion: 'Other', type: 'wishlist_only', excludeMode: 'manual' },
      'excludeMode',
    ],
    [{ title: 'Bad date', occasion: 'Other', eventDate: '2026-02-31' }, 'eventDate'],
  ])('rejects invalid create data %j', async (payload, field) => {
    const response = await makeHandlers(createMemoryGroupStore().store).create(
      makeRequest('https://planner.example.test/api/groups', {
        method: 'POST',
        origin: 'https://planner.example.test',
        body: payload,
      }),
    );
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(body.error.fieldErrors[field]).toBeDefined();
  });

  it('lists only the organiser groups in newest-first paginated order with counts', async () => {
    const memory = createMemoryGroupStore([
      makeGroup(GROUP_A, OWNER_ID, { createdAt: new Date('2026-12-18T00:00:00.000Z') }),
      makeGroup(GROUP_B, OWNER_ID, { createdAt: new Date('2026-12-19T00:00:00.000Z') }),
      makeGroup(GROUP_C, OTHER_OWNER_ID, { createdAt: new Date('2026-12-20T00:00:00.000Z') }),
    ]);
    const response = await makeHandlers(memory.store).list(
      makeRequest('https://planner.example.test/api/groups?page=2&limit=1'),
    );
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.groups.map((group: { id: string }) => group.id)).toEqual([GROUP_A]);
    expect(body.pagination).toEqual({ page: 2, limit: 1, total: 2, totalPages: 2 });
    expect(memory.getLastListParams()).toEqual({ limit: 1, offset: 1 });
    expect(JSON.stringify(body)).not.toContain(GROUP_C);

    const newestPage = await makeHandlers(memory.store).list(
      makeRequest('https://planner.example.test/api/groups?page=1&limit=1'),
    );
    expect((await newestPage.json()).groups[0].id).toBe(GROUP_B);
  });

  it('rejects invalid pagination and offsets that exceed safe integer bounds', async () => {
    const handlers = makeHandlers(createMemoryGroupStore().store);
    for (const query of ['page=0', 'limit=101', 'page=9007199254740991&limit=100']) {
      const response = await handlers.list(
        makeRequest(`https://planner.example.test/api/groups?${query}`),
      );
      expect(response.status).toBe(400);
    }
  });

  it('returns 404 for another organiser group and validates group IDs', async () => {
    const memory = createMemoryGroupStore([makeGroup(GROUP_C, OTHER_OWNER_ID)]);
    const handlers = makeHandlers(memory.store);
    const forbidden = await handlers.get(
      makeRequest(`https://planner.example.test/api/groups/${GROUP_C}`),
      GROUP_C,
    );
    expect(forbidden.status).toBe(404);
    expect((await forbidden.json()).error.code).toBe('GROUP_NOT_FOUND');

    const invalidId = await handlers.get(
      makeRequest('https://planner.example.test/api/groups/not-a-uuid'),
      'not-a-uuid',
    );
    expect(invalidId.status).toBe(400);
  });

  it('updates editable metadata but rejects immutable fields and drawn/archived groups', async () => {
    const memory = createMemoryGroupStore([
      makeGroup(GROUP_A, OWNER_ID),
      makeGroup(GROUP_B, OWNER_ID, { status: 'drawn', drawnAt: new Date() }),
      makeGroup(GROUP_C, OWNER_ID, { status: 'archived' }),
      makeGroup(GROUP_D, OWNER_ID, { type: 'wishlist_only' }),
    ]);
    const handlers = makeHandlers(memory.store);
    const updated = await handlers.update(
      makeRequest(`https://planner.example.test/api/groups/${GROUP_A}`, {
        method: 'PATCH',
        origin: 'https://planner.example.test',
        body: { title: 'Updated exchange', budgetMinor: 250000 },
      }),
      GROUP_A,
    );
    expect(updated.status).toBe(200);
    expect((await updated.json()).group.title).toBe('Updated exchange');

    const immutable = await handlers.update(
      makeRequest(`https://planner.example.test/api/groups/${GROUP_A}`, {
        method: 'PATCH',
        origin: 'https://planner.example.test',
        body: { type: 'wishlist_only' },
      }),
      GROUP_A,
    );
    expect(immutable.status).toBe(400);

    const incompatibleSettings = await handlers.update(
      makeRequest(`https://planner.example.test/api/groups/${GROUP_D}`, {
        method: 'PATCH',
        origin: 'https://planner.example.test',
        body: { excludeMode: 'manual' },
      }),
      GROUP_D,
    );
    expect(incompatibleSettings.status).toBe(400);

    for (const id of [GROUP_B, GROUP_C]) {
      const response = await handlers.update(
        makeRequest(`https://planner.example.test/api/groups/${id}`, {
          method: 'PATCH',
          origin: 'https://planner.example.test',
          body: { title: 'Forbidden update' },
        }),
        id,
      );
      expect(response.status).toBe(409);
      expect((await response.json()).error.code).toBe('GROUP_NOT_EDITABLE');
    }
  });

  it('accepts switching excludeMode to none while preserving metadata through PATCH', async () => {
    const memory = createMemoryGroupStore([
      makeGroup(GROUP_A, OWNER_ID, {
        excludeMode: 'manual',
        title: 'Keep this title',
        budgetMinor: 250000,
      }),
    ]);
    const response = await makeHandlers(memory.store).update(
      makeRequest(`https://planner.example.test/api/groups/${GROUP_A}`, {
        method: 'PATCH',
        origin: 'https://planner.example.test',
        body: { excludeMode: 'none' },
      }),
      GROUP_A,
    );
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(body.group).toMatchObject({
      id: GROUP_A,
      excludeMode: 'none',
      title: 'Keep this title',
      budgetMinor: 250000,
    });
    expect(body.group.organiserUserId).toBeUndefined();
  });

  it('archives idempotently and preserves group/participant/history rows', async () => {
    const memory = createMemoryGroupStore([makeGroup(GROUP_A, OWNER_ID)]);
    const participant: GroupParticipantRecord = {
      id: randomUUID(),
      name: 'Participant',
      participatesInDraw: true,
      isOrganiser: false,
      inviteStatus: 'joined',
      createdAt: new Date(),
    };
    memory.participants.set(GROUP_A, [participant]);
    memory.historyIds.add('historical-assignment-marker');
    const handlers = makeHandlers(memory.store);
    const request = () =>
      makeRequest(`https://planner.example.test/api/groups/${GROUP_A}/archive`, {
        method: 'POST',
        origin: 'https://planner.example.test',
        body: {},
      });

    const first = await handlers.archive(request(), GROUP_A);
    const repeated = await handlers.archive(request(), GROUP_A);
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ status: 'archived', alreadyArchived: false });
    expect(await repeated.json()).toEqual({ status: 'archived', alreadyArchived: true });
    expect(memory.groups.get(GROUP_A)?.status).toBe('archived');
    expect(memory.participants.get(GROUP_A)).toHaveLength(1);
    expect(memory.historyIds.has('historical-assignment-marker')).toBe(true);
    expect('delete' in handlers).toBe(false);
  });

  it('never returns participant email or secret assignment fields from group details', async () => {
    const memory = createMemoryGroupStore([makeGroup(GROUP_A, OWNER_ID)]);
    memory.participants.set(GROUP_A, [
      {
        id: randomUUID(),
        name: 'A participant',
        participatesInDraw: true,
        isOrganiser: false,
        inviteStatus: 'joined',
        createdAt: new Date(),
      },
    ]);
    const response = await makeHandlers(memory.store).get(
      makeRequest(`https://planner.example.test/api/groups/${GROUP_A}`),
      GROUP_A,
    );
    const bodyText = await response.text();
    expect(response.status).toBe(200);
    expect(bodyText).not.toContain('assignments');
    expect(bodyText).not.toContain('receiverId');
    expect(bodyText).not.toContain('email');
    expect(bodyText).not.toContain('inviteTokenHash');
  });

  it('returns a generic error when group creation transaction fails', async () => {
    const memory = createMemoryGroupStore();
    memory.setFailCreate(true);
    const response = await makeHandlers(memory.store).create(
      makeRequest('https://planner.example.test/api/groups', {
        method: 'POST',
        origin: 'https://planner.example.test',
        body: { title: 'Family Exchange', occasion: 'Other' },
      }),
    );
    expect(response.status).toBe(500);
    const bodyText = await response.text();
    expect(bodyText).toContain('INTERNAL_ERROR');
    expect(bodyText).not.toContain('database connection detail');
  });

  it('rejects oversized group create and update payloads before reaching the store', async () => {
    let storeCalled = false;
    const memory = createMemoryGroupStore([makeGroup(GROUP_A, OWNER_ID)]);
    const guardedStore = {
      ...memory.store,
      async createGroup(...args: Parameters<typeof memory.store.createGroup>) {
        storeCalled = true;
        return memory.store.createGroup(...args);
      },
      async updateOwnedEditableGroup(
        ...args: Parameters<typeof memory.store.updateOwnedEditableGroup>
      ) {
        storeCalled = true;
        return memory.store.updateOwnedEditableGroup(...args);
      },
    };
    const handlers = makeHandlers(guardedStore);
    const oversizedBody = {
      title: 'Family Exchange',
      occasion: 'Other',
      padding: 'x'.repeat(17 * 1024),
    };

    const createRes = await handlers.create(
      makeRequest('https://planner.example.test/api/groups', {
        method: 'POST',
        origin: 'https://planner.example.test',
        body: oversizedBody,
      }),
    );
    expect(createRes.status).toBe(413);
    expect((await createRes.json()).error.code).toBe('PAYLOAD_TOO_LARGE');

    const updateRes = await handlers.update(
      makeRequest(`https://planner.example.test/api/groups/${GROUP_A}`, {
        method: 'PATCH',
        origin: 'https://planner.example.test',
        body: oversizedBody,
      }),
      GROUP_A,
    );
    expect(updateRes.status).toBe(413);
    expect((await updateRes.json()).error.code).toBe('PAYLOAD_TOO_LARGE');
    expect(storeCalled).toBe(false);
  });
});
