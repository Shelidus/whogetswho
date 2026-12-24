import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { hashInviteToken, verifyCapabilityToken } from '@/lib/auth/tokens';
import type { SessionUser } from '@/lib/auth/session';
import { createParticipantApiHandlers } from '@/lib/participants/api';
import { createDrizzleParticipantStore } from '@/lib/participants/drizzle-store';
import type {
  ParticipantCreateData,
  ParticipantRecord,
  ParticipantStore,
  ParticipantUpdateData,
} from '@/lib/participants/types';
import {
  MAX_GROUP_SIZE,
  getParticipantNameKey,
  participantCreateSchema,
  participantUpdateSchema,
} from '@/lib/validation/schemas';

const OWNER_ID = '10000000-0000-4000-8000-000000000001';
const OTHER_OWNER_ID = '10000000-0000-4000-8000-000000000002';
const GROUP_A = '20000000-0000-4000-8000-000000000001';
const GROUP_B = '20000000-0000-4000-8000-000000000002';
const GROUP_DRAWN = '20000000-0000-4000-8000-000000000003';
const GROUP_ARCHIVED = '20000000-0000-4000-8000-000000000004';
const MISSING_ID = '30000000-0000-4000-8000-000000000099';
const APP_ORIGIN = 'https://planner.example.test';
const INVITE_SECRET = 'i'.repeat(64);

type FakeGroupStatus = 'draft' | 'open' | 'drawn' | 'archived';
type FakeInviteStatus = 'pending' | 'joined' | 'opened_reveal';

interface FakeGroup {
  id: string;
  organiserUserId: string;
  status: FakeGroupStatus;
}

interface StoredParticipant {
  id: string;
  groupId: string;
  name: string;
  email: string | null;
  participatesInDraw: boolean;
  isOrganiser: boolean;
  inviteTokenHash: string;
  inviteStatus: FakeInviteStatus;
  createdAt: Date;
}

type StoreFailureMethod = 'list' | 'create' | 'update' | 'delete' | 'rotate';

function toParticipantRecord(participant: StoredParticipant): ParticipantRecord {
  return {
    id: participant.id,
    name: participant.name,
    hasEmail: participant.email !== null,
    participatesInDraw: participant.participatesInDraw,
    isOrganiser: participant.isOrganiser,
    inviteStatus: participant.inviteStatus,
    createdAt: participant.createdAt,
  };
}

function createMemoryParticipantStore() {
  const groups = new Map<string, FakeGroup>();
  const participants = new Map<string, StoredParticipant[]>();
  const assignedParticipantIds = new Set<string>();
  const failureByMethod = new Map<StoreFailureMethod, string>();
  let sequence = 0;

  function nextDate(): Date {
    sequence += 1;
    return new Date(Date.UTC(2026, 0, 1, 0, 0, sequence));
  }

  function listForGroup(groupId: string): StoredParticipant[] {
    return participants.get(groupId) ?? [];
  }

  function findOwnedGroup(groupId: string, organiserUserId: string): FakeGroup | undefined {
    const group = groups.get(groupId);
    return group?.organiserUserId === organiserUserId ? group : undefined;
  }

  function maybeFail(method: StoreFailureMethod) {
    const message = failureByMethod.get(method);
    if (message) {
      failureByMethod.delete(method);
      throw new Error(message);
    }
  }

  const store: ParticipantStore = {
    async listParticipants(groupId, organiserUserId) {
      maybeFail('list');
      if (!findOwnedGroup(groupId, organiserUserId)) return { status: 'group_not_found' };
      const rows = listForGroup(groupId)
        .slice()
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id))
        .map(toParticipantRecord);
      return { status: 'listed', participants: rows };
    },

    async createParticipant(groupId, organiserUserId, data: ParticipantCreateData) {
      maybeFail('create');
      const group = findOwnedGroup(groupId, organiserUserId);
      if (!group) return { status: 'group_not_found' };
      if (group.status !== 'draft' && group.status !== 'open') {
        return { status: 'group_not_editable' };
      }
      const current = listForGroup(groupId);
      if (current.length >= MAX_GROUP_SIZE) return { status: 'limit_reached' };
      const nameKey = getParticipantNameKey(data.name);
      if (current.some((participant) => getParticipantNameKey(participant.name) === nameKey)) {
        return { status: 'duplicate_name' };
      }
      const participant: StoredParticipant = {
        id: randomUUID(),
        groupId,
        name: data.name,
        email: data.email,
        participatesInDraw: data.participatesInDraw,
        isOrganiser: false,
        inviteTokenHash: data.inviteTokenHash,
        inviteStatus: 'pending',
        createdAt: nextDate(),
      };
      participants.set(groupId, [...current, participant]);
      return { status: 'created', participant: toParticipantRecord(participant) };
    },

    async updateParticipant(groupId, organiserUserId, participantId, data: ParticipantUpdateData) {
      maybeFail('update');
      const group = findOwnedGroup(groupId, organiserUserId);
      if (!group) return { status: 'group_not_found' };
      if (group.status !== 'draft' && group.status !== 'open') {
        return { status: 'group_not_editable' };
      }
      const current = listForGroup(groupId);
      const existing = current.find((participant) => participant.id === participantId);
      if (!existing) return { status: 'participant_not_found' };
      if (data.name !== undefined) {
        const nameKey = getParticipantNameKey(data.name);
        if (
          current.some(
            (participant) =>
              participant.id !== participantId &&
              getParticipantNameKey(participant.name) === nameKey,
          )
        ) {
          return { status: 'duplicate_name' };
        }
      }
      const updated: StoredParticipant = {
        ...existing,
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.email !== undefined ? { email: data.email } : {}),
        ...(data.participatesInDraw !== undefined
          ? { participatesInDraw: data.participatesInDraw }
          : {}),
      };
      participants.set(
        groupId,
        current.map((participant) => (participant.id === participantId ? updated : participant)),
      );
      return { status: 'updated', participant: toParticipantRecord(updated) };
    },

    async deleteParticipant(groupId, organiserUserId, participantId) {
      maybeFail('delete');
      const group = findOwnedGroup(groupId, organiserUserId);
      if (!group) return { status: 'group_not_found' };
      if (group.status !== 'draft' && group.status !== 'open') {
        return { status: 'group_not_editable' };
      }
      const current = listForGroup(groupId);
      const existing = current.find((participant) => participant.id === participantId);
      if (!existing) return { status: 'participant_not_found' };
      if (existing.isOrganiser) return { status: 'organiser_protected' };
      if (assignedParticipantIds.has(participantId)) return { status: 'has_assignments' };
      participants.set(
        groupId,
        current.filter((participant) => participant.id !== participantId),
      );
      return { status: 'deleted' };
    },

    async rotateParticipantToken(groupId, organiserUserId, participantId, inviteTokenHash) {
      maybeFail('rotate');
      const group = findOwnedGroup(groupId, organiserUserId);
      if (!group) return { status: 'group_not_found' };
      if (group.status === 'archived') return { status: 'group_not_editable' };
      const current = listForGroup(groupId);
      if (!current.some((participant) => participant.id === participantId)) {
        return { status: 'participant_not_found' };
      }
      participants.set(
        groupId,
        current.map((participant) =>
          participant.id === participantId ? { ...participant, inviteTokenHash } : participant,
        ),
      );
      return { status: 'rotated' };
    },
  };

  return {
    store,
    groups,
    participants,
    addGroup(id: string, organiserUserId = OWNER_ID, status: FakeGroupStatus = 'open') {
      groups.set(id, { id, organiserUserId, status });
    },
    addParticipant(
      groupId: string,
      overrides: Partial<StoredParticipant> & { name: string },
    ): StoredParticipant {
      const participant: StoredParticipant = {
        id: overrides.id ?? randomUUID(),
        groupId,
        name: overrides.name,
        email: overrides.email ?? null,
        participatesInDraw: overrides.participatesInDraw ?? true,
        isOrganiser: overrides.isOrganiser ?? false,
        inviteTokenHash: overrides.inviteTokenHash ?? hashInviteToken(randomUUID(), INVITE_SECRET),
        inviteStatus: overrides.inviteStatus ?? 'pending',
        createdAt: overrides.createdAt ?? nextDate(),
      };
      participants.set(groupId, [...listForGroup(groupId), participant]);
      return participant;
    },
    markAssigned(participantId: string) {
      assignedParticipantIds.add(participantId);
    },
    failNext(method: StoreFailureMethod, message: string) {
      failureByMethod.set(method, message);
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
  options: {
    method?: string;
    body?: unknown;
    origin?: string;
    headers?: Record<string, string>;
  } = {},
) {
  const headers = new Headers(options.headers);
  if (options.body !== undefined) headers.set('content-type', 'application/json');
  if (options.origin !== undefined) headers.set('origin', options.origin);
  return new Request(url, {
    method: options.method ?? 'GET',
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
}

function makeHandlers(store: ParticipantStore, user: SessionUser | null = makeUser()) {
  return createParticipantApiHandlers({
    store,
    appOrigin: APP_ORIGIN,
    inviteTokenSecret: INVITE_SECRET,
    authenticate: async () => user,
  });
}

function participantsUrl(groupId: string): string {
  return `${APP_ORIGIN}/api/groups/${groupId}/participants`;
}

function participantUrl(groupId: string, participantId: string): string {
  return `${APP_ORIGIN}/api/groups/${groupId}/participants/${participantId}`;
}

function rotateUrl(groupId: string, participantId: string): string {
  return `${APP_ORIGIN}/api/groups/${groupId}/participants/${participantId}/rotate-token`;
}

function tokenFromInviteUrl(inviteUrl: string): string {
  const parsed = new URL(inviteUrl);
  expect(parsed.origin).toBe(APP_ORIGIN);
  expect(parsed.pathname).toBe('/i');
  expect(parsed.search).toBe('');
  expect(parsed.hash.length).toBeGreaterThan(1);
  return decodeURIComponent(parsed.hash.slice(1));
}

describe('participant management APIs', () => {
  it('creates a participant, stores only the token hash, and hides email/token material', async () => {
    const memory = createMemoryParticipantStore();
    memory.addGroup(GROUP_A);
    const handlers = makeHandlers(memory.store);

    const response = await handlers.create(
      makeRequest(participantsUrl(GROUP_A), {
        method: 'POST',
        origin: APP_ORIGIN,
        body: {
          name: '  Alice  ',
          email: ' Alice@Example.COM ',
          participatesInDraw: true,
        },
      }),
      GROUP_A,
    );
    const body = await response.json();
    expect(response.status).toBe(201);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(body.participant).toMatchObject({
      name: 'Alice',
      hasEmail: true,
      participatesInDraw: true,
      isOrganiser: false,
      inviteStatus: 'pending',
    });
    expect(body.participant.email).toBeUndefined();
    expect(body.participant.inviteTokenHash).toBeUndefined();
    expect(typeof body.inviteUrl).toBe('string');

    const stored = memory.participants.get(GROUP_A)?.[0];
    expect(stored).toBeDefined();
    expect(stored?.email).toBe('alice@example.com');
    expect(stored?.inviteTokenHash).toMatch(/^[a-f0-9]{64}$/);

    const rawToken = tokenFromInviteUrl(body.inviteUrl);
    expect(rawToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(stored?.inviteTokenHash).toBe(hashInviteToken(rawToken, INVITE_SECRET));
    expect(stored?.inviteTokenHash).not.toBe(rawToken);
    expect(verifyCapabilityToken('invite', rawToken, stored!.inviteTokenHash, INVITE_SECRET)).toBe(
      true,
    );
    expect(verifyCapabilityToken('session', rawToken, stored!.inviteTokenHash, INVITE_SECRET)).toBe(
      false,
    );

    const responseText = JSON.stringify(body);
    expect(responseText).not.toContain('alice@example.com');
    expect(responseText).not.toContain(stored!.inviteTokenHash);
    expect(responseText).not.toContain('inviteTokenHash');
    expect(JSON.stringify(stored)).not.toContain(rawToken);
  });

  it('rejects invalid, overlong, extra-field, and duplicate participant inputs', async () => {
    expect(participantCreateSchema.parse({ name: 'A' }).participatesInDraw).toBe(true);
    expect(participantCreateSchema.safeParse({ name: 'a'.repeat(32) }).success).toBe(true);
    expect(participantCreateSchema.safeParse({ name: 'a'.repeat(33) }).success).toBe(false);
    expect(participantCreateSchema.safeParse({ name: 'A', email: 'bad' }).success).toBe(false);
    expect(participantCreateSchema.safeParse({ name: 'A', isOrganiser: true }).success).toBe(false);
    expect(participantCreateSchema.safeParse({ name: 'A', inviteTokenHash: 'leak' }).success).toBe(
      false,
    );
    expect(participantUpdateSchema.safeParse({}).success).toBe(false);
    expect(participantUpdateSchema.safeParse({ isOrganiser: true }).success).toBe(false);

    const memory = createMemoryParticipantStore();
    memory.addGroup(GROUP_A);
    memory.addParticipant(GROUP_A, { name: 'Alice' });
    const handlers = makeHandlers(memory.store);

    const duplicate = await handlers.create(
      makeRequest(participantsUrl(GROUP_A), {
        method: 'POST',
        origin: APP_ORIGIN,
        body: { name: '  aLiCe ' },
      }),
      GROUP_A,
    );
    expect(duplicate.status).toBe(400);
    const duplicateBody = await duplicate.json();
    expect(duplicateBody.error.code).toBe('VALIDATION_ERROR');
    expect(duplicateBody.error.fieldErrors.name).toBeDefined();
    expect(duplicateBody.inviteUrl).toBeUndefined();
    expect(memory.participants.get(GROUP_A)).toHaveLength(1);

    const overlong = await handlers.create(
      makeRequest(participantsUrl(GROUP_A), {
        method: 'POST',
        origin: APP_ORIGIN,
        body: { name: 'b'.repeat(33) },
      }),
      GROUP_A,
    );
    expect(overlong.status).toBe(400);
    expect((await overlong.json()).error.fieldErrors.name).toBeDefined();

    const injectedOrganiser = await handlers.create(
      makeRequest(participantsUrl(GROUP_A), {
        method: 'POST',
        origin: APP_ORIGIN,
        body: { name: 'Bob', isOrganiser: true },
      }),
      GROUP_A,
    );
    expect(injectedOrganiser.status).toBe(400);
    expect(memory.participants.get(GROUP_A)).toHaveLength(1);

    const emptyUpdate = await handlers.update(
      makeRequest(participantUrl(GROUP_A, MISSING_ID), {
        method: 'PATCH',
        origin: APP_ORIGIN,
        body: {},
      }),
      GROUP_A,
      MISSING_ID,
    );
    expect(emptyUpdate.status).toBe(400);
    expect((await emptyUpdate.json()).error.code).toBe('VALIDATION_ERROR');
  });

  it('lists participants with hasEmail and no email addresses, hashes, or raw tokens', async () => {
    const memory = createMemoryParticipantStore();
    memory.addGroup(GROUP_A);
    const withEmail = memory.addParticipant(GROUP_A, {
      name: 'Alice',
      email: 'alice@example.com',
      inviteStatus: 'joined',
    });
    const withoutEmail = memory.addParticipant(GROUP_A, {
      name: 'Bob',
      email: null,
    });
    const organiser = memory.addParticipant(GROUP_A, {
      name: 'Organiser',
      isOrganiser: true,
      participatesInDraw: false,
    });
    const response = await makeHandlers(memory.store).list(
      makeRequest(participantsUrl(GROUP_A)),
      GROUP_A,
    );
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(body.participantCount).toBe(3);
    expect(body.participants.map((participant: ParticipantRecord) => participant.name)).toEqual([
      withEmail.name,
      withoutEmail.name,
      organiser.name,
    ]);
    expect(
      body.participants.map((participant: { hasEmail: boolean }) => participant.hasEmail),
    ).toEqual([true, false, false]);
    expect(body.participants[2].isOrganiser).toBe(true);
    expect(body.participants[2].participatesInDraw).toBe(false);

    const text = JSON.stringify(body);
    expect(text).not.toContain('alice@example.com');
    expect(text).not.toContain(withEmail.inviteTokenHash);
    expect(text).not.toContain(withoutEmail.inviteTokenHash);
    expect(text).not.toContain(organiser.inviteTokenHash);
    expect(text).not.toContain('inviteTokenHash');
    expect(text).not.toContain('/i/');
  });

  it('updates participant details, supports organiser opt-out, and rejects duplicates/foreign participants', async () => {
    const memory = createMemoryParticipantStore();
    memory.addGroup(GROUP_A);
    memory.addGroup(GROUP_B, OWNER_ID);
    const alice = memory.addParticipant(GROUP_A, {
      name: 'Alice',
      email: 'alice@example.com',
      participatesInDraw: true,
    });
    memory.addParticipant(GROUP_A, { name: 'Bob' });
    const organiser = memory.addParticipant(GROUP_A, {
      name: 'Organiser',
      isOrganiser: true,
      participatesInDraw: true,
    });
    const foreign = memory.addParticipant(GROUP_B, { name: 'Foreign' });
    const handlers = makeHandlers(memory.store);

    const updated = await handlers.update(
      makeRequest(participantUrl(GROUP_A, alice.id), {
        method: 'PATCH',
        origin: APP_ORIGIN,
        body: { name: '  ALICE ', email: null, participatesInDraw: false },
      }),
      GROUP_A,
      alice.id,
    );
    const updatedBody = await updated.json();
    expect(updated.status).toBe(200);
    expect(updatedBody.participant).toMatchObject({
      id: alice.id,
      name: 'ALICE',
      hasEmail: false,
      participatesInDraw: false,
      isOrganiser: false,
    });
    expect(JSON.stringify(updatedBody)).not.toContain('alice@example.com');
    expect(JSON.stringify(updatedBody)).not.toContain(alice.inviteTokenHash);
    expect(memory.participants.get(GROUP_A)?.[0]?.email).toBeNull();

    const restoredEmail = await handlers.update(
      makeRequest(participantUrl(GROUP_A, alice.id), {
        method: 'PATCH',
        origin: APP_ORIGIN,
        body: { email: 'New.Address@Example.com' },
      }),
      GROUP_A,
      alice.id,
    );
    const restoredBody = await restoredEmail.json();
    expect(restoredEmail.status).toBe(200);
    expect(restoredBody.participant.hasEmail).toBe(true);
    expect(JSON.stringify(restoredBody)).not.toContain('new.address@example.com');
    expect(memory.participants.get(GROUP_A)?.[0]?.email).toBe('new.address@example.com');

    const duplicate = await handlers.update(
      makeRequest(participantUrl(GROUP_A, alice.id), {
        method: 'PATCH',
        origin: APP_ORIGIN,
        body: { name: '  bOB ' },
      }),
      GROUP_A,
      alice.id,
    );
    expect(duplicate.status).toBe(400);
    expect((await duplicate.json()).error.fieldErrors.name).toBeDefined();
    expect(memory.participants.get(GROUP_A)?.[0]?.name).toBe('ALICE');

    const organiserUpdate = await handlers.update(
      makeRequest(participantUrl(GROUP_A, organiser.id), {
        method: 'PATCH',
        origin: APP_ORIGIN,
        body: { participatesInDraw: false },
      }),
      GROUP_A,
      organiser.id,
    );
    expect(organiserUpdate.status).toBe(200);
    expect((await organiserUpdate.json()).participant).toMatchObject({
      isOrganiser: true,
      participatesInDraw: false,
    });

    const foreignUpdate = await handlers.update(
      makeRequest(participantUrl(GROUP_A, foreign.id), {
        method: 'PATCH',
        origin: APP_ORIGIN,
        body: { name: 'Stolen' },
      }),
      GROUP_A,
      foreign.id,
    );
    expect(foreignUpdate.status).toBe(404);
    expect((await foreignUpdate.json()).error.code).toBe('PARTICIPANT_NOT_FOUND');
    expect(memory.participants.get(GROUP_B)?.[0]?.name).toBe('Foreign');

    const unknown = await handlers.update(
      makeRequest(participantUrl(GROUP_A, MISSING_ID), {
        method: 'PATCH',
        origin: APP_ORIGIN,
        body: { name: 'Nobody' },
      }),
      GROUP_A,
      MISSING_ID,
    );
    expect(unknown.status).toBe(404);
    expect((await unknown.json()).error.code).toBe('PARTICIPANT_NOT_FOUND');
  });

  it('updates a participant addressed with an uppercase UUID without a false duplicate-name error', async () => {
    const participantId = '40000000-0000-4000-8000-000000000001';
    const siblingId = '40000000-0000-4000-8000-000000000002';
    const createdAt = new Date('2026-01-01T00:00:00.000Z');
    const selectResults = [
      [{ status: 'draft' }],
      [{ id: participantId }],
      [
        { id: participantId, name: 'Alice' },
        { id: siblingId, name: 'Bob' },
      ],
    ];
    let selectIndex = 0;
    const fakeDb = {
      async transaction<T>(callback: (tx: unknown) => Promise<T>): Promise<T> {
        return callback({
          select() {
            const result = selectResults[selectIndex];
            selectIndex += 1;
            const chain = {
              from: () => chain,
              where: () => chain,
              limit: () => chain,
              for: () => chain,
              then: (
                onFulfilled: (value: unknown) => unknown,
                onRejected?: (reason: unknown) => unknown,
              ) => Promise.resolve(result).then(onFulfilled, onRejected),
            };
            return chain;
          },
          update() {
            const chain = {
              set: () => chain,
              where: () => chain,
              returning: async () => [
                {
                  id: participantId,
                  name: 'ALICE',
                  email: null,
                  participatesInDraw: true,
                  isOrganiser: false,
                  inviteStatus: 'pending',
                  createdAt,
                },
              ],
            };
            return chain;
          },
        });
      },
    } as unknown as Parameters<typeof createDrizzleParticipantStore>[0];

    const result = await createDrizzleParticipantStore(fakeDb).updateParticipant(
      GROUP_A,
      OWNER_ID,
      participantId.toUpperCase(),
      { name: 'ALICE' },
    );

    expect(result).toEqual({
      status: 'updated',
      participant: {
        id: participantId,
        name: 'ALICE',
        hasEmail: false,
        participatesInDraw: true,
        isOrganiser: false,
        inviteStatus: 'pending',
        createdAt,
      },
    });
    expect(selectIndex).toBe(3);
  });

  it('validates the app origin before mutation and builds invite URLs with the URL API', async () => {
    const memory = createMemoryParticipantStore();
    memory.addGroup(GROUP_A);
    const validHandlers = createParticipantApiHandlers({
      store: memory.store,
      appOrigin: 'https://planner.example.test/',
      inviteTokenSecret: INVITE_SECRET,
      authenticate: async () => makeUser(),
    });
    const created = await validHandlers.create(
      makeRequest(participantsUrl(GROUP_A), {
        method: 'POST',
        origin: 'https://planner.example.test',
        body: { name: 'Alice' },
      }),
      GROUP_A,
    );
    const body = await created.json();
    expect(created.status).toBe(201);
    expect(body.inviteUrl).toMatch(/^https:\/\/planner\.example\.test\/i#[A-Za-z0-9_-]{43}$/);

    const invalidMemory = createMemoryParticipantStore();
    invalidMemory.addGroup(GROUP_A);
    for (const appOrigin of [
      'https://planner.example.test/app',
      'https://planner.example.test?campaign=1',
    ]) {
      const invalidHandlers = createParticipantApiHandlers({
        store: invalidMemory.store,
        appOrigin,
        inviteTokenSecret: INVITE_SECRET,
        authenticate: async () => makeUser(),
      });
      const response = await invalidHandlers.create(
        makeRequest(participantsUrl(GROUP_A), {
          method: 'POST',
          origin: 'https://planner.example.test',
          body: { name: 'Alice' },
        }),
        GROUP_A,
      );
      expect(response.status).toBe(500);
      expect((await response.json()).error.code).toBe('INTERNAL_ERROR');
    }
    expect(invalidMemory.participants.get(GROUP_A)).toBeUndefined();
  });

  it('removes non-organiser participants but protects the organiser and assigned participants', async () => {
    const memory = createMemoryParticipantStore();
    memory.addGroup(GROUP_A);
    const removable = memory.addParticipant(GROUP_A, { name: 'Bob' });
    const organiser = memory.addParticipant(GROUP_A, {
      name: 'Organiser',
      isOrganiser: true,
    });
    const assigned = memory.addParticipant(GROUP_A, { name: 'Assigned' });
    memory.markAssigned(assigned.id);
    const handlers = makeHandlers(memory.store);

    const removed = await handlers.remove(
      makeRequest(participantUrl(GROUP_A, removable.id), {
        method: 'DELETE',
        origin: APP_ORIGIN,
      }),
      GROUP_A,
      removable.id,
    );
    expect(removed.status).toBe(204);
    expect(removed.headers.get('cache-control')).toBe('private, no-store');
    expect(await removed.text()).toBe('');
    expect(memory.participants.get(GROUP_A)?.map((participant) => participant.id)).not.toContain(
      removable.id,
    );

    const organiserDelete = await handlers.remove(
      makeRequest(participantUrl(GROUP_A, organiser.id), {
        method: 'DELETE',
        origin: APP_ORIGIN,
      }),
      GROUP_A,
      organiser.id,
    );
    expect(organiserDelete.status).toBe(409);
    expect((await organiserDelete.json()).error.code).toBe('PARTICIPANT_ORGANISER_PROTECTED');
    expect(memory.participants.get(GROUP_A)?.some((p) => p.id === organiser.id)).toBe(true);

    const assignedDelete = await handlers.remove(
      makeRequest(participantUrl(GROUP_A, assigned.id), {
        method: 'DELETE',
        origin: APP_ORIGIN,
      }),
      GROUP_A,
      assigned.id,
    );
    expect(assignedDelete.status).toBe(409);
    expect((await assignedDelete.json()).error.code).toBe('PARTICIPANT_HAS_ASSIGNMENTS');
    expect(memory.participants.get(GROUP_A)?.some((p) => p.id === assigned.id)).toBe(true);

    const unknownDelete = await handlers.remove(
      makeRequest(participantUrl(GROUP_A, MISSING_ID), {
        method: 'DELETE',
        origin: APP_ORIGIN,
      }),
      GROUP_A,
      MISSING_ID,
    );
    expect(unknownDelete.status).toBe(404);
    expect((await unknownDelete.json()).error.code).toBe('PARTICIPANT_NOT_FOUND');
  });

  it('enforces 500-participant cap and draft/open-only roster mutations', async () => {
    const memory = createMemoryParticipantStore();
    memory.addGroup(GROUP_A);
    for (let index = 0; index < MAX_GROUP_SIZE; index += 1) {
      memory.addParticipant(GROUP_A, { name: `Person ${index}` });
    }
    memory.addGroup(GROUP_DRAWN, OWNER_ID, 'drawn');
    memory.addGroup(GROUP_ARCHIVED, OWNER_ID, 'archived');
    const drawnParticipant = memory.addParticipant(GROUP_DRAWN, { name: 'Drawn Person' });
    const archivedParticipant = memory.addParticipant(GROUP_ARCHIVED, { name: 'Archived Person' });
    const handlers = makeHandlers(memory.store);

    const atLimit = await handlers.create(
      makeRequest(participantsUrl(GROUP_A), {
        method: 'POST',
        origin: APP_ORIGIN,
        body: { name: 'One Too Many' },
      }),
      GROUP_A,
    );
    expect(atLimit.status).toBe(400);
    const atLimitBody = await atLimit.json();
    expect(atLimitBody.error.code).toBe('VALIDATION_ERROR');
    expect(atLimitBody.error.fieldErrors.participants).toBeDefined();
    expect(memory.participants.get(GROUP_A)).toHaveLength(MAX_GROUP_SIZE);

    for (const [group, participant, status] of [
      [GROUP_DRAWN, drawnParticipant, 'drawn'],
      [GROUP_ARCHIVED, archivedParticipant, 'archived'],
    ] as const) {
      const createResponse = await handlers.create(
        makeRequest(participantsUrl(group), {
          method: 'POST',
          origin: APP_ORIGIN,
          body: { name: `New ${status}` },
        }),
        group,
      );
      expect(createResponse.status).toBe(409);
      expect((await createResponse.json()).error.code).toBe('GROUP_NOT_EDITABLE');

      const updateResponse = await handlers.update(
        makeRequest(participantUrl(group, participant.id), {
          method: 'PATCH',
          origin: APP_ORIGIN,
          body: { name: `Changed ${status}` },
        }),
        group,
        participant.id,
      );
      expect(updateResponse.status).toBe(409);
      expect((await updateResponse.json()).error.code).toBe('GROUP_NOT_EDITABLE');

      const deleteResponse = await handlers.remove(
        makeRequest(participantUrl(group, participant.id), {
          method: 'DELETE',
          origin: APP_ORIGIN,
        }),
        group,
        participant.id,
      );
      expect(deleteResponse.status).toBe(409);
      expect((await deleteResponse.json()).error.code).toBe('GROUP_NOT_EDITABLE');

      const listResponse = await handlers.list(makeRequest(participantsUrl(group)), group);
      expect(listResponse.status).toBe(200);
      expect((await listResponse.json()).participantCount).toBe(1);
    }
  });

  it('requires authentication, enforces same-origin mutations, and isolates group ownership', async () => {
    const memory = createMemoryParticipantStore();
    memory.addGroup(GROUP_A);
    memory.addGroup(GROUP_B, OTHER_OWNER_ID);
    const alice = memory.addParticipant(GROUP_A, { name: 'Alice' });
    const foreign = memory.addParticipant(GROUP_B, { name: 'Foreign' });
    const unauthHandlers = makeHandlers(memory.store, null);
    const handlers = makeHandlers(memory.store);

    const unauthResponses = await Promise.all([
      unauthHandlers.list(makeRequest(participantsUrl(GROUP_A)), GROUP_A),
      unauthHandlers.create(
        makeRequest(participantsUrl(GROUP_A), {
          method: 'POST',
          origin: APP_ORIGIN,
          body: { name: 'Bob' },
        }),
        GROUP_A,
      ),
      unauthHandlers.update(
        makeRequest(participantUrl(GROUP_A, alice.id), {
          method: 'PATCH',
          origin: APP_ORIGIN,
          body: { name: 'Bob' },
        }),
        GROUP_A,
        alice.id,
      ),
      unauthHandlers.remove(
        makeRequest(participantUrl(GROUP_A, alice.id), {
          method: 'DELETE',
          origin: APP_ORIGIN,
        }),
        GROUP_A,
        alice.id,
      ),
      unauthHandlers.rotateToken(
        makeRequest(rotateUrl(GROUP_A, alice.id), {
          method: 'POST',
          origin: APP_ORIGIN,
        }),
        GROUP_A,
        alice.id,
      ),
    ]);
    expect(unauthResponses.map((response) => response.status)).toEqual([401, 401, 401, 401, 401]);

    const crossOriginResponses = await Promise.all([
      handlers.create(
        makeRequest(participantsUrl(GROUP_A), {
          method: 'POST',
          origin: 'https://attacker.example',
          body: { name: 'Bob' },
        }),
        GROUP_A,
      ),
      handlers.update(
        makeRequest(participantUrl(GROUP_A, alice.id), {
          method: 'PATCH',
          origin: 'https://attacker.example',
          body: { name: 'Bob' },
        }),
        GROUP_A,
        alice.id,
      ),
      handlers.remove(
        makeRequest(participantUrl(GROUP_A, alice.id), {
          method: 'DELETE',
          origin: 'https://attacker.example',
        }),
        GROUP_A,
        alice.id,
      ),
      handlers.rotateToken(
        makeRequest(rotateUrl(GROUP_A, alice.id), {
          method: 'POST',
          origin: 'https://attacker.example',
        }),
        GROUP_A,
        alice.id,
      ),
      handlers.create(
        makeRequest(participantsUrl(GROUP_A), {
          method: 'POST',
          headers: { 'sec-fetch-site': 'cross-site' },
          body: { name: 'Bob' },
        }),
        GROUP_A,
      ),
    ]);
    expect(crossOriginResponses.map((response) => response.status)).toEqual([
      403, 403, 403, 403, 403,
    ]);
    for (const response of crossOriginResponses) {
      expect((await response.json()).error.code).toBe('FORBIDDEN_ORIGIN');
    }
    expect(memory.participants.get(GROUP_A)).toHaveLength(1);
    expect(memory.participants.get(GROUP_A)?.[0]?.inviteTokenHash).toBe(alice.inviteTokenHash);

    const foreignGroupResponses = await Promise.all([
      handlers.list(makeRequest(participantsUrl(GROUP_B)), GROUP_B),
      handlers.create(
        makeRequest(participantsUrl(GROUP_B), {
          method: 'POST',
          origin: APP_ORIGIN,
          body: { name: 'Intruder' },
        }),
        GROUP_B,
      ),
      handlers.update(
        makeRequest(participantUrl(GROUP_B, foreign.id), {
          method: 'PATCH',
          origin: APP_ORIGIN,
          body: { name: 'Intruder' },
        }),
        GROUP_B,
        foreign.id,
      ),
      handlers.remove(
        makeRequest(participantUrl(GROUP_B, foreign.id), {
          method: 'DELETE',
          origin: APP_ORIGIN,
        }),
        GROUP_B,
        foreign.id,
      ),
      handlers.rotateToken(
        makeRequest(rotateUrl(GROUP_B, foreign.id), {
          method: 'POST',
          origin: APP_ORIGIN,
        }),
        GROUP_B,
        foreign.id,
      ),
    ]);
    for (const response of foreignGroupResponses) {
      expect(response.status).toBe(404);
      expect((await response.json()).error.code).toBe('GROUP_NOT_FOUND');
    }
    expect(memory.participants.get(GROUP_B)?.[0]?.name).toBe('Foreign');

    const invalidGroup = await handlers.list(
      makeRequest(participantsUrl('not-a-uuid')),
      'not-a-uuid',
    );
    expect(invalidGroup.status).toBe(400);
    expect((await invalidGroup.json()).error.code).toBe('INVALID_GROUP_ID');
    const invalidParticipant = await handlers.rotateToken(
      makeRequest(rotateUrl(GROUP_A, 'not-a-uuid'), {
        method: 'POST',
        origin: APP_ORIGIN,
      }),
      GROUP_A,
      'not-a-uuid',
    );
    expect(invalidParticipant.status).toBe(400);
    expect((await invalidParticipant.json()).error.code).toBe('INVALID_PARTICIPANT_ID');
  });

  it('rotates invitation tokens, invalidates the previous token, and allows rotation for drawn but not archived groups', async () => {
    const memory = createMemoryParticipantStore();
    memory.addGroup(GROUP_A);
    memory.addGroup(GROUP_DRAWN, OWNER_ID, 'drawn');
    memory.addGroup(GROUP_ARCHIVED, OWNER_ID, 'archived');
    const handlers = makeHandlers(memory.store);

    const created = await handlers.create(
      makeRequest(participantsUrl(GROUP_A), {
        method: 'POST',
        origin: APP_ORIGIN,
        body: { name: 'Alice' },
      }),
      GROUP_A,
    );
    const createdBody = await created.json();
    const participantId = createdBody.participant.id as string;
    const oldToken = tokenFromInviteUrl(createdBody.inviteUrl);
    const oldHash = memory.participants.get(GROUP_A)?.[0]?.inviteTokenHash;
    expect(oldHash).toBe(hashInviteToken(oldToken, INVITE_SECRET));

    const rotated = await handlers.rotateToken(
      makeRequest(rotateUrl(GROUP_A, participantId), {
        method: 'POST',
        origin: APP_ORIGIN,
      }),
      GROUP_A,
      participantId,
    );
    const rotatedBody = await rotated.json();
    expect(rotated.status).toBe(200);
    expect(rotated.headers.get('cache-control')).toBe('private, no-store');
    expect(Object.keys(rotatedBody)).toEqual(['inviteUrl']);
    const newToken = tokenFromInviteUrl(rotatedBody.inviteUrl);
    const newHash = memory.participants.get(GROUP_A)?.[0]?.inviteTokenHash;
    expect(newToken).not.toBe(oldToken);
    expect(newHash).not.toBe(oldHash);
    expect(newHash).toBe(hashInviteToken(newToken, INVITE_SECRET));
    expect(verifyCapabilityToken('invite', oldToken, newHash!, INVITE_SECRET)).toBe(false);
    expect(verifyCapabilityToken('invite', newToken, newHash!, INVITE_SECRET)).toBe(true);
    expect(JSON.stringify(rotatedBody)).not.toContain(newHash!);
    expect(JSON.stringify(rotatedBody)).not.toContain(oldHash!);

    const drawnParticipant = memory.addParticipant(GROUP_DRAWN, { name: 'Drawn Person' });
    const drawnBefore = drawnParticipant.inviteTokenHash;
    const drawnRotated = await handlers.rotateToken(
      makeRequest(rotateUrl(GROUP_DRAWN, drawnParticipant.id), {
        method: 'POST',
        origin: APP_ORIGIN,
      }),
      GROUP_DRAWN,
      drawnParticipant.id,
    );
    expect(drawnRotated.status).toBe(200);
    expect(memory.participants.get(GROUP_DRAWN)?.[0]?.inviteTokenHash).not.toBe(drawnBefore);

    const archivedParticipant = memory.addParticipant(GROUP_ARCHIVED, { name: 'Archived Person' });
    const archivedHash = archivedParticipant.inviteTokenHash;
    const archivedRotated = await handlers.rotateToken(
      makeRequest(rotateUrl(GROUP_ARCHIVED, archivedParticipant.id), {
        method: 'POST',
        origin: APP_ORIGIN,
      }),
      GROUP_ARCHIVED,
      archivedParticipant.id,
    );
    expect(archivedRotated.status).toBe(409);
    expect((await archivedRotated.json()).error.code).toBe('GROUP_NOT_EDITABLE');
    expect(memory.participants.get(GROUP_ARCHIVED)?.[0]?.inviteTokenHash).toBe(archivedHash);

    const unknownRotate = await handlers.rotateToken(
      makeRequest(rotateUrl(GROUP_A, MISSING_ID), {
        method: 'POST',
        origin: APP_ORIGIN,
      }),
      GROUP_A,
      MISSING_ID,
    );
    expect(unknownRotate.status).toBe(404);
    expect((await unknownRotate.json()).error.code).toBe('PARTICIPANT_NOT_FOUND');
  });

  it('rotates an organiser participant token without allowing organiser deletion', async () => {
    const memory = createMemoryParticipantStore();
    memory.addGroup(GROUP_A);
    const organiser = memory.addParticipant(GROUP_A, {
      name: 'Organiser',
      isOrganiser: true,
    });
    const oldHash = organiser.inviteTokenHash;
    const rotated = await makeHandlers(memory.store).rotateToken(
      makeRequest(rotateUrl(GROUP_A, organiser.id), {
        method: 'POST',
        origin: APP_ORIGIN,
      }),
      GROUP_A,
      organiser.id,
    );
    const body = await rotated.json();
    expect(rotated.status).toBe(200);
    const newToken = tokenFromInviteUrl(body.inviteUrl);
    const stored = memory.participants.get(GROUP_A)?.[0];
    expect(stored?.isOrganiser).toBe(true);
    expect(stored?.inviteTokenHash).not.toBe(oldHash);
    expect(stored?.inviteTokenHash).toBe(hashInviteToken(newToken, INVITE_SECRET));
  });

  it('returns generic errors for store/token failures without leaking secrets or changing state', async () => {
    const memory = createMemoryParticipantStore();
    memory.addGroup(GROUP_A);
    const handlers = makeHandlers(memory.store);

    memory.failNext('create', 'database connection detail must not leak');
    const failedCreate = await handlers.create(
      makeRequest(participantsUrl(GROUP_A), {
        method: 'POST',
        origin: APP_ORIGIN,
        body: { name: 'Alice' },
      }),
      GROUP_A,
    );
    expect(failedCreate.status).toBe(500);
    const failedCreateText = await failedCreate.text();
    expect(failedCreateText).toContain('INTERNAL_ERROR');
    expect(failedCreateText).not.toContain('database connection detail');
    expect(failedCreateText).not.toContain('/i/');
    expect(memory.participants.get(GROUP_A)).toBeUndefined();

    memory.failNext('rotate', 'unique constraint token hash detail');
    const failedRotate = await handlers.rotateToken(
      makeRequest(rotateUrl(GROUP_A, MISSING_ID), {
        method: 'POST',
        origin: APP_ORIGIN,
      }),
      GROUP_A,
      MISSING_ID,
    );
    expect(failedRotate.status).toBe(500);
    const failedRotateText = await failedRotate.text();
    expect(failedRotateText).toContain('INTERNAL_ERROR');
    expect(failedRotateText).not.toContain('unique constraint');
    expect(failedRotateText).not.toContain('/i/');

    const shortSecretHandlers = createParticipantApiHandlers({
      store: memory.store,
      appOrigin: APP_ORIGIN,
      inviteTokenSecret: 'too-short',
      authenticate: async () => makeUser(),
    });
    const misconfigured = await shortSecretHandlers.create(
      makeRequest(participantsUrl(GROUP_A), {
        method: 'POST',
        origin: APP_ORIGIN,
        body: { name: 'Alice' },
      }),
      GROUP_A,
    );
    expect(misconfigured.status).toBe(500);
    expect(await misconfigured.json()).toEqual({
      error: { code: 'INTERNAL_ERROR', message: 'The request could not be completed.' },
    });
    expect(memory.participants.get(GROUP_A)).toBeUndefined();
  });

  it('passes every participant mutation through the transaction wrapper and propagates fake transaction errors', async () => {
    // The fake throws before any write, so this verifies only transaction-wrapper
    // entry and failure propagation. PostgreSQL rollback after a partial write,
    // row locking, and concurrent mutation behavior remain unverified here.
    let transactionCount = 0;
    const transactionFailure = new Error('forced transaction failure');
    const fakeDb = {
      async transaction(callback: (tx: { select: () => never }) => Promise<unknown>) {
        transactionCount += 1;
        return callback({
          select() {
            throw transactionFailure;
          },
        });
      },
    } as unknown as Parameters<typeof createDrizzleParticipantStore>[0];
    const store = createDrizzleParticipantStore(fakeDb);
    const operations: Array<() => Promise<unknown>> = [
      () =>
        store.createParticipant(GROUP_A, OWNER_ID, {
          name: 'Alice',
          email: null,
          participatesInDraw: true,
          inviteTokenHash: 'a'.repeat(64),
        }),
      () => store.updateParticipant(GROUP_A, OWNER_ID, MISSING_ID, { name: 'Updated' }),
      () => store.deleteParticipant(GROUP_A, OWNER_ID, MISSING_ID),
      () => store.rotateParticipantToken(GROUP_A, OWNER_ID, MISSING_ID, 'b'.repeat(64)),
    ];

    for (const run of operations) {
      await expect(run()).rejects.toBe(transactionFailure);
    }
    expect(transactionCount).toBe(4);
  });

  it('rejects oversized participant add and update payloads before reaching the store', async () => {
    let storeCalled = false;
    const memory = createMemoryParticipantStore();
    const guardedStore = {
      ...memory.store,
      async createParticipant(...args: Parameters<typeof memory.store.createParticipant>) {
        storeCalled = true;
        return memory.store.createParticipant(...args);
      },
      async updateParticipant(...args: Parameters<typeof memory.store.updateParticipant>) {
        storeCalled = true;
        return memory.store.updateParticipant(...args);
      },
    };
    const handlers = makeHandlers(guardedStore);
    const oversizedBody = { name: 'Alice', padding: 'x'.repeat(17 * 1024) };

    const addRes = await handlers.create(
      makeRequest(participantsUrl(GROUP_A), {
        method: 'POST',
        origin: APP_ORIGIN,
        body: oversizedBody,
      }),
      GROUP_A,
    );
    expect(addRes.status).toBe(413);
    expect((await addRes.json()).error.code).toBe('PAYLOAD_TOO_LARGE');

    const updateRes = await handlers.update(
      makeRequest(participantUrl(GROUP_A, MISSING_ID), {
        method: 'PATCH',
        origin: APP_ORIGIN,
        body: oversizedBody,
      }),
      GROUP_A,
      MISSING_ID,
    );
    expect(updateRes.status).toBe(413);
    expect((await updateRes.json()).error.code).toBe('PAYLOAD_TOO_LARGE');
    expect(storeCalled).toBe(false);
  });
});
