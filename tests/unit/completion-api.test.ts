import { describe, expect, it, vi } from 'vitest';
import {
  createGroupCompletionApiHandlers,
  MAX_GROUP_COMPLETION_REQUEST_BYTES,
} from '@/lib/groups/completion-api';
import type {
  GroupCompletionData,
  GroupCompletionStore,
  GroupCompletionStoreResult,
} from '@/lib/groups/completion-types';
import type { GroupRecord } from '@/lib/groups/types';
import type { SessionUser } from '@/lib/auth/session';
import { createInviteToken, hashInviteToken, verifyCapabilityToken } from '@/lib/auth/tokens';
import { expandExclusionRules } from '@/lib/validation/exclusions';
import { groupCompletionSchema, MAX_EXCLUSION_RULES } from '@/lib/validation/schemas';

const drawMocks = vi.hoisted(() => ({ generateAssignments: vi.fn() }));
vi.mock('@/lib/matching/draw', () => drawMocks);

const OWNER_ID = '10000000-0000-4000-8000-000000000001';
const GROUP_ID = '20000000-0000-4000-8000-000000000001';
const P_IDS = [
  '30000000-0000-4000-8000-000000000001',
  '30000000-0000-4000-8000-000000000002',
  '30000000-0000-4000-8000-000000000003',
  '30000000-0000-4000-8000-000000000004',
] as const;
const APP_ORIGIN = 'https://planner.example.test';
const INVITE_SECRET = 'i'.repeat(64);
const NOW = new Date('2026-12-22T12:00:00.000Z');

function basePayload() {
  return {
    type: 'draw',
    title: 'Winter Team Exchange',
    occasion: 'Secret Santa',
    eventDate: '2026-12-25',
    budgetMinor: 200_000,
    currency: 'INR',
    description: 'Bring one thoughtful gift for the exchange.',
    excludeMode: 'manual',
    exclusionDirection: 'mutual',
    participants: [
      { clientId: 'organiser', name: 'Alex', participatesInDraw: true, isOrganiser: true },
      { clientId: 'p1', name: 'Sam', participatesInDraw: true, isOrganiser: false },
      {
        clientId: 'p2',
        name: 'Jordan',
        participatesInDraw: true,
        isOrganiser: false,
        email: '  JORDAN@Example.com ',
      },
      { clientId: 'p3', name: 'Taylor', participatesInDraw: true, isOrganiser: false },
    ],
    exclusions: [
      { giverId: 'p1', excludedId: 'p2', direction: 'mutual' },
      { giverId: 'p2', excludedId: 'p3', direction: 'one_way' },
    ],
  };
}

function createMemoryCompletionStore() {
  let completeCalls = 0;
  let lastOrganiserUserId: string | null = null;
  let lastData: GroupCompletionData | null = null;
  let failure: Error | null = null;

  const store: GroupCompletionStore = {
    async completeGroup(organiserUserId, data): Promise<GroupCompletionStoreResult> {
      completeCalls += 1;
      lastOrganiserUserId = organiserUserId;
      lastData = data;
      if (failure) {
        const error = failure;
        failure = null;
        throw error;
      }
      const group: GroupRecord = {
        id: GROUP_ID,
        organiserUserId,
        type: data.type,
        status: 'open',
        title: data.title,
        occasion: data.occasion,
        eventDate: data.eventDate,
        budgetMinor: data.budgetMinor,
        currency: data.currency,
        message: data.message,
        excludeMode: data.excludeMode,
        drawnAt: null,
        createdAt: NOW,
        updatedAt: NOW,
      };
      const participants = data.participants.map((participant, index) => ({
        id: participant.id,
        clientId: participant.clientId,
        name: participant.name,
        participatesInDraw: participant.participatesInDraw,
        isOrganiser: participant.isOrganiser,
        inviteStatus: 'pending' as const,
        createdAt: new Date(NOW.getTime() + index * 1000),
      }));
      return { group, participants };
    },
  };

  return {
    store,
    getCompleteCalls: () => completeCalls,
    getLastOrganiserUserId: () => lastOrganiserUserId,
    getLastData: () => lastData,
    failNext(message: string) {
      failure = new Error(message);
    },
  };
}

function makeUser(id = OWNER_ID): SessionUser {
  return {
    id,
    email: 'organiser@example.com',
    displayName: 'Alex',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
  };
}

function makeIdGenerator() {
  let count = 0;
  return {
    fn() {
      const id = P_IDS[count];
      if (!id) throw new Error('Unexpected participant ID request.');
      count += 1;
      return id;
    },
    getCount: () => count,
  };
}

function makeRequest(
  body: unknown = basePayload(),
  options: {
    origin?: string | null;
    rawBody?: string;
    url?: string;
  } = {},
) {
  const headers = new Headers();
  if (options.rawBody === undefined) headers.set('content-type', 'application/json');
  else headers.set('content-type', 'application/json');
  if (options.origin !== null) headers.set('origin', options.origin ?? APP_ORIGIN);
  return new Request(options.url ?? `${APP_ORIGIN}/api/groups/complete`, {
    method: 'POST',
    headers,
    ...(options.rawBody !== undefined
      ? { body: options.rawBody }
      : body !== undefined
        ? { body: JSON.stringify(body) }
        : {}),
  });
}

function makeHandlers(
  store: GroupCompletionStore,
  options: {
    user?: SessionUser | null;
    appOrigin?: string;
    inviteTokenSecret?: string;
    generateParticipantId?: () => string;
    createInviteToken?: (secret: string) => { token: string; tokenHash: string };
  } = {},
) {
  const user = options.user === undefined ? makeUser() : options.user;
  return createGroupCompletionApiHandlers({
    store,
    appOrigin: options.appOrigin ?? APP_ORIGIN,
    inviteTokenSecret: options.inviteTokenSecret ?? INVITE_SECRET,
    authenticate: async () => user,
    ...(options.generateParticipantId
      ? { generateParticipantId: options.generateParticipantId }
      : {}),
    ...(options.createInviteToken ? { createInviteToken: options.createInviteToken } : {}),
  });
}

function inviteTokenFromUrl(inviteUrl: string): string {
  const parsed = new URL(inviteUrl);
  expect(parsed.origin).toBe(APP_ORIGIN);
  expect(parsed.pathname).toBe('/i');
  expect(parsed.search).toBe('');
  expect(parsed.hash.length).toBeGreaterThan(1);
  return decodeURIComponent(parsed.hash.slice(1));
}

describe('atomic group completion API', () => {
  it('persists group, organiser, participants, and expanded exclusions with hashed tokens in one store operation', async () => {
    // Handler/store fakes verify contract behavior only; live PostgreSQL atomicity,
    // rollback, and uniqueness constraints remain unverified in this workspace.
    const memory = createMemoryCompletionStore();
    const idGenerator = makeIdGenerator();
    let tokenCalls = 0;
    const handlers = makeHandlers(memory.store, {
      generateParticipantId: idGenerator.fn,
      createInviteToken(secret) {
        tokenCalls += 1;
        return createInviteToken(secret);
      },
    });

    const response = await handlers.complete(makeRequest());
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(memory.getCompleteCalls()).toBe(1);
    expect(memory.getLastOrganiserUserId()).toBe(OWNER_ID);
    expect(idGenerator.getCount()).toBe(4);
    expect(tokenCalls).toBe(4);
    expect(drawMocks.generateAssignments).not.toHaveBeenCalled();

    const stored = memory.getLastData();
    expect(stored).not.toBeNull();
    if (!stored) return;

    expect(stored).toMatchObject({
      type: 'draw',
      title: 'Winter Team Exchange',
      occasion: 'Secret Santa',
      eventDate: '2026-12-25',
      budgetMinor: 200_000,
      currency: 'INR',
      message: 'Bring one thoughtful gift for the exchange.',
      excludeMode: 'manual',
    });
    expect(stored.participants).toHaveLength(4);
    expect(
      stored.participants.map((participant) => ({
        clientId: participant.clientId,
        id: participant.id,
        userId: participant.userId,
        name: participant.name,
        email: participant.email,
        participatesInDraw: participant.participatesInDraw,
        isOrganiser: participant.isOrganiser,
      })),
    ).toEqual([
      {
        clientId: 'organiser',
        id: P_IDS[0],
        userId: OWNER_ID,
        name: 'Alex',
        email: 'organiser@example.com',
        participatesInDraw: true,
        isOrganiser: true,
      },
      {
        clientId: 'p1',
        id: P_IDS[1],
        userId: null,
        name: 'Sam',
        email: null,
        participatesInDraw: true,
        isOrganiser: false,
      },
      {
        clientId: 'p2',
        id: P_IDS[2],
        userId: null,
        name: 'Jordan',
        email: 'jordan@example.com',
        participatesInDraw: true,
        isOrganiser: false,
      },
      {
        clientId: 'p3',
        id: P_IDS[3],
        userId: null,
        name: 'Taylor',
        email: null,
        participatesInDraw: true,
        isOrganiser: false,
      },
    ]);

    expect(stored.exclusions).toEqual(
      expandExclusionRules([
        { giverId: P_IDS[1], excludedId: P_IDS[2], direction: 'mutual' },
        { giverId: P_IDS[2], excludedId: P_IDS[3], direction: 'one_way' },
      ]),
    );

    const responseParticipants = body.participants as Array<Record<string, unknown>>;
    expect(body.participantCount).toBe(4);
    expect(responseParticipants).toHaveLength(4);
    expect(
      responseParticipants.map((participant) => ({
        id: participant.id,
        clientId: participant.clientId,
        name: participant.name,
        participatesInDraw: participant.participatesInDraw,
        isOrganiser: participant.isOrganiser,
        inviteStatus: participant.inviteStatus,
      })),
    ).toEqual([
      {
        id: P_IDS[0],
        clientId: 'organiser',
        name: 'Alex',
        participatesInDraw: true,
        isOrganiser: true,
        inviteStatus: 'pending',
      },
      {
        id: P_IDS[1],
        clientId: 'p1',
        name: 'Sam',
        participatesInDraw: true,
        isOrganiser: false,
        inviteStatus: 'pending',
      },
      {
        id: P_IDS[2],
        clientId: 'p2',
        name: 'Jordan',
        participatesInDraw: true,
        isOrganiser: false,
        inviteStatus: 'pending',
      },
      {
        id: P_IDS[3],
        clientId: 'p3',
        name: 'Taylor',
        participatesInDraw: true,
        isOrganiser: false,
        inviteStatus: 'pending',
      },
    ]);

    expect(body.group).toEqual({
      id: GROUP_ID,
      type: 'draw',
      status: 'open',
      title: 'Winter Team Exchange',
      occasion: 'Secret Santa',
      eventDate: '2026-12-25',
      budgetMinor: 200_000,
      currency: 'INR',
      description: 'Bring one thoughtful gift for the exchange.',
      excludeMode: 'manual',
      drawnAt: null,
      createdAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
    });

    const storedHashes = stored.participants.map((participant) => participant.inviteTokenHash);
    expect(new Set(storedHashes).size).toBe(4);
    const rawTokens: string[] = [];
    responseParticipants.forEach((participant, index) => {
      const inviteUrl = String(participant.inviteUrl);
      const rawToken = inviteTokenFromUrl(inviteUrl);
      rawTokens.push(rawToken);
      expect(rawToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(storedHashes[index]).toMatch(/^[a-f0-9]{64}$/);
      expect(storedHashes[index]).toBe(hashInviteToken(rawToken, INVITE_SECRET));
      expect(storedHashes[index]).not.toBe(rawToken);
      expect(verifyCapabilityToken('invite', rawToken, storedHashes[index]!, INVITE_SECRET)).toBe(
        true,
      );
      expect(verifyCapabilityToken('session', rawToken, storedHashes[index]!, INVITE_SECRET)).toBe(
        false,
      );
    });
    expect(new Set(rawTokens).size).toBe(4);
    expect(JSON.stringify(stored)).not.toContain(rawTokens[0]!);

    const bodyText = JSON.stringify(body);
    expect(bodyText).not.toContain(OWNER_ID);
    expect(bodyText).not.toContain('organiserUserId');
    expect(bodyText).not.toContain('organiser@example.com');
    expect(bodyText).not.toContain('jordan@example.com');
    expect(bodyText).not.toContain('inviteTokenHash');
    expect(bodyText).not.toContain('"userId"');
    expect(bodyText).not.toContain('assignments');
    for (const hash of storedHashes) expect(bodyText).not.toContain(hash);
  });

  it('completes wishlist-only groups without requiring active drawers', async () => {
    const memory = createMemoryCompletionStore();
    const idGenerator = makeIdGenerator();
    const handlers = makeHandlers(memory.store, {
      generateParticipantId: idGenerator.fn,
    });
    const payload = {
      ...basePayload(),
      type: 'wishlist_only',
      excludeMode: 'none',
      exclusions: [],
      participants: [
        { clientId: 'organiser', name: 'Alex', participatesInDraw: false, isOrganiser: true },
        { clientId: 'p1', name: 'Sam', participatesInDraw: false, isOrganiser: false },
        { clientId: 'p2', name: 'Jordan', participatesInDraw: false, isOrganiser: false },
      ],
    };

    const response = await handlers.complete(makeRequest(payload));
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(memory.getCompleteCalls()).toBe(1);
    expect(idGenerator.getCount()).toBe(3);
    const stored = memory.getLastData();
    expect(stored?.type).toBe('wishlist_only');
    expect(stored?.excludeMode).toBe('none');
    expect(stored?.exclusions).toEqual([]);
    expect(stored?.participants.map((participant) => participant.participatesInDraw)).toEqual([
      false,
      false,
      false,
    ]);
    expect(body.participantCount).toBe(3);
    expect(drawMocks.generateAssignments).not.toHaveBeenCalled();
  });

  it('requires authentication and same-origin requests before reading or writing anything', async () => {
    const unauthenticatedMemory = createMemoryCompletionStore();
    const unauthenticated = await makeHandlers(unauthenticatedMemory.store, {
      user: null,
    }).complete(makeRequest());
    expect(unauthenticated.status).toBe(401);
    expect(unauthenticated.headers.get('cache-control')).toBe('private, no-store');
    expect((await unauthenticated.json()).error.code).toBe('UNAUTHENTICATED');
    expect(unauthenticatedMemory.getCompleteCalls()).toBe(0);

    const crossOriginMemory = createMemoryCompletionStore();
    const crossOrigin = await makeHandlers(crossOriginMemory.store).complete(
      makeRequest(basePayload(), { origin: 'https://attacker.example' }),
    );
    expect(crossOrigin.status).toBe(403);
    expect(crossOrigin.headers.get('cache-control')).toBe('private, no-store');
    expect((await crossOrigin.json()).error.code).toBe('FORBIDDEN_ORIGIN');
    expect(crossOriginMemory.getCompleteCalls()).toBe(0);
  });

  it('rejects malformed, oversized, and invalid completion payloads without token generation or writes', async () => {
    const memory = createMemoryCompletionStore();
    const idGenerator = makeIdGenerator();
    let tokenCalls = 0;
    const handlers = makeHandlers(memory.store, {
      generateParticipantId: idGenerator.fn,
      createInviteToken(secret) {
        tokenCalls += 1;
        return createInviteToken(secret);
      },
    });

    const malformed = await handlers.complete(makeRequest(basePayload(), { rawBody: '{"type":' }));
    expect(malformed.status).toBe(400);
    expect(malformed.headers.get('cache-control')).toBe('private, no-store');
    expect((await malformed.json()).error.code).toBe('INVALID_JSON');

    const base = basePayload();
    const participants = base.participants;
    const inactiveP5 = {
      clientId: 'p4',
      name: 'Casey',
      participatesInDraw: false,
      isOrganiser: false,
    };
    const invalidCases: Array<{ name: string; body: unknown; field?: string }> = [
      { name: 'unknown top-level field', body: { ...base, extra: true } },
      { name: 'missing event date', body: { ...base, eventDate: null }, field: 'eventDate' },
      {
        name: 'impossible event date',
        body: { ...base, eventDate: '2026-02-31' },
        field: 'eventDate',
      },
      { name: 'missing budget', body: { ...base, budgetMinor: null }, field: 'budgetMinor' },
      { name: 'negative budget', body: { ...base, budgetMinor: -1 }, field: 'budgetMinor' },
      { name: 'fractional budget', body: { ...base, budgetMinor: 1.5 }, field: 'budgetMinor' },
      { name: 'budget above cap', body: { ...base, budgetMinor: 5_000_001 }, field: 'budgetMinor' },
      { name: 'empty message', body: { ...base, description: '   ' }, field: 'description' },
      {
        name: 'overlong message',
        body: { ...base, description: 'x'.repeat(2049) },
        field: 'description',
      },
      { name: 'invalid type', body: { ...base, type: 'other' }, field: 'type' },
      { name: 'invalid occasion', body: { ...base, occasion: 'Birthday' }, field: 'occasion' },
      {
        name: 'unsupported exclusion mode',
        body: { ...base, excludeMode: 'previous_draw' },
        field: 'excludeMode',
      },
      {
        name: 'invalid exclusion direction',
        body: { ...base, exclusionDirection: 'both' },
        field: 'exclusionDirection',
      },
      {
        name: 'fewer than three participants',
        body: {
          ...base,
          participants: participants.slice(0, 2),
          exclusions: [],
          excludeMode: 'none',
        },
        field: 'participants',
      },
      {
        name: 'more than 500 participants',
        body: {
          ...base,
          excludeMode: 'none',
          exclusions: [],
          participants: Array.from({ length: 501 }, (_, index) => ({
            clientId: `slot-${index}`,
            name: `Person ${index}`,
            participatesInDraw: true,
            isOrganiser: index === 0,
          })),
        },
        field: 'participants',
      },
      {
        name: 'duplicate local client IDs',
        body: {
          ...base,
          participants: participants.map((participant, index) =>
            index === 2 ? { ...participant, clientId: 'p1' } : participant,
          ),
        },
      },
      {
        name: 'duplicate participant names case-insensitively',
        body: {
          ...base,
          participants: participants.map((participant, index) =>
            index === 2 ? { ...participant, name: '  SAM ' } : participant,
          ),
        },
      },
      {
        name: 'organiser email supplied by client',
        body: {
          ...base,
          participants: participants.map((participant, index) =>
            index === 0 ? { ...participant, email: 'organiser@example.com' } : participant,
          ),
        },
        field: 'participants.0.email',
      },
      {
        name: 'participant email invalid',
        body: {
          ...base,
          participants: participants.map((participant, index) =>
            index === 2 ? { ...participant, email: 'not-an-email' } : participant,
          ),
        },
        field: 'participants.2.email',
      },
      {
        name: 'unknown participant field',
        body: {
          ...base,
          participants: participants.map((participant, index) =>
            index === 1 ? { ...participant, userId: OWNER_ID } : participant,
          ),
        },
      },
      {
        name: 'missing organiser',
        body: {
          ...base,
          exclusions: [],
          excludeMode: 'none',
          participants: participants.map((participant) => ({
            ...participant,
            isOrganiser: false,
          })),
        },
        field: 'participants',
      },
      {
        name: 'multiple organisers',
        body: {
          ...base,
          participants: participants.map((participant, index) =>
            index === 1 ? { ...participant, isOrganiser: true } : participant,
          ),
        },
        field: 'participants',
      },
      {
        name: 'invalid participation flag',
        body: {
          ...base,
          participants: participants.map((participant, index) =>
            index === 1 ? { ...participant, participatesInDraw: 'yes' } : participant,
          ),
        },
        field: 'participants.1.participatesInDraw',
      },
      {
        name: 'draw with fewer than three active drawers',
        body: {
          ...base,
          excludeMode: 'none',
          exclusions: [],
          participants: participants.map((participant, index) =>
            index >= 2 ? { ...participant, participatesInDraw: false } : participant,
          ),
        },
        field: 'participants',
      },
      {
        name: 'exclusions with fewer than four active drawers',
        body: {
          ...base,
          excludeMode: 'manual',
          exclusions: [{ giverId: 'p1', excludedId: 'p2', direction: 'mutual' }],
          participants: participants.map((participant, index) =>
            index === 3 ? { ...participant, participatesInDraw: false } : participant,
          ),
        },
        field: 'exclusions',
      },
      {
        name: 'wishlist-only group with manual exclusions',
        body: { ...base, type: 'wishlist_only', excludeMode: 'manual', exclusions: [] },
        field: 'excludeMode',
      },
      {
        name: 'wishlist-only group with exclusions',
        body: { ...base, type: 'wishlist_only', excludeMode: 'none' },
        field: 'exclusions',
      },
      {
        name: 'excludeMode none with exclusions',
        body: { ...base, excludeMode: 'none' },
        field: 'exclusions',
      },
      {
        name: 'exclusion references unknown participant',
        body: {
          ...base,
          exclusions: [{ giverId: 'p1', excludedId: 'ghost', direction: 'mutual' }],
        },
        field: 'exclusions.0.excludedId',
      },
      {
        name: 'exclusion references inactive participant',
        body: {
          ...base,
          participants: [...participants, inactiveP5],
          exclusions: [{ giverId: 'p1', excludedId: 'p4', direction: 'mutual' }],
        },
        field: 'exclusions.0.excludedId',
      },
      {
        name: 'self exclusion',
        body: {
          ...base,
          exclusions: [{ giverId: 'p1', excludedId: 'p1', direction: 'mutual' }],
        },
      },
      {
        name: 'duplicate or overlapping exclusion rules',
        body: {
          ...base,
          exclusions: [
            ...base.exclusions,
            { giverId: 'p1', excludedId: 'p2', direction: 'one_way' },
          ],
        },
      },
      {
        name: 'unknown exclusion field',
        body: {
          ...base,
          exclusions: [{ giverId: 'p1', excludedId: 'p2', direction: 'mutual', extra: true }],
        },
      },
    ];

    for (const invalid of invalidCases) {
      const response = await handlers.complete(makeRequest(invalid.body));
      expect(response.status, invalid.name).toBe(400);
      expect(response.headers.get('cache-control'), invalid.name).toBe('private, no-store');
      const errorBody = await response.json();
      expect(errorBody.error.code, invalid.name).toBe('VALIDATION_ERROR');
      expect(errorBody.error.fieldErrors, invalid.name).toBeDefined();
      if (invalid.field) {
        expect(errorBody.error.fieldErrors[invalid.field], invalid.name).toBeDefined();
      }
    }

    const tooManyRules = groupCompletionSchema.safeParse({
      ...base,
      exclusions: Array.from({ length: MAX_EXCLUSION_RULES + 1 }, (_, index) => ({
        giverId: `giver-${index}`,
        excludedId: `receiver-${index}`,
        direction: 'mutual',
      })),
    });
    expect(tooManyRules.success).toBe(false);
    if (!tooManyRules.success) {
      expect(
        tooManyRules.error.issues.some(
          (issue) =>
            issue.path[0] === 'exclusions' && issue.message.includes(String(MAX_EXCLUSION_RULES)),
        ),
      ).toBe(true);
    }

    expect(memory.getCompleteCalls()).toBe(0);
    expect(idGenerator.getCount()).toBe(0);
    expect(tokenCalls).toBe(0);
  });

  it('enforces the 1 MiB body cap for Content-Length and chunked streams', async () => {
    const memory = createMemoryCompletionStore();
    const idGenerator = makeIdGenerator();
    let tokenCalls = 0;
    const handlers = makeHandlers(memory.store, {
      generateParticipantId: idGenerator.fn,
      createInviteToken(secret) {
        tokenCalls += 1;
        return createInviteToken(secret);
      },
    });

    const oversized = await handlers.complete(
      makeRequest(basePayload(), {
        rawBody: JSON.stringify({
          ...basePayload(),
          padding: 'x'.repeat(MAX_GROUP_COMPLETION_REQUEST_BYTES),
        }),
      }),
    );
    expect(oversized.status).toBe(400);
    expect(oversized.headers.get('cache-control')).toBe('private, no-store');
    const oversizedBody = await oversized.json();
    expect(oversizedBody.error.code).toBe('VALIDATION_ERROR');
    expect(oversizedBody.error.fieldErrors._root).toBeDefined();

    const chunkBytes = 64 * 1024;
    const totalChunks = 40;
    let nextChunk = 0;
    let canceled = false;
    const chunk = new Uint8Array(chunkBytes).fill(0x78);
    const streamBody = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          if (nextChunk < totalChunks) {
            nextChunk += 1;
            controller.enqueue(chunk.slice());
          } else {
            controller.close();
          }
        },
        cancel() {
          canceled = true;
        },
      },
      { highWaterMark: 0 },
    );
    const streamRequest = new Request(`${APP_ORIGIN}/api/groups/complete`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: APP_ORIGIN },
      body: streamBody,
      duplex: 'half',
    } as RequestInit & { duplex: 'half' });
    expect(streamRequest.headers.get('content-length')).toBeNull();

    const streamed = await handlers.complete(streamRequest);
    const streamedBody = await streamed.json();
    expect(streamed.status).toBe(400);
    expect(streamed.headers.get('cache-control')).toBe('private, no-store');
    expect(streamedBody.error.code).toBe('VALIDATION_ERROR');
    expect(streamedBody.error.fieldErrors._root).toBeDefined();
    expect(canceled).toBe(true);
    // 16 chunks equal exactly 1 MiB; the 17th exceeds the limit and must stop the read.
    expect(nextChunk).toBeLessThanOrEqual(18);

    expect(memory.getCompleteCalls()).toBe(0);
    expect(idGenerator.getCount()).toBe(0);
    expect(tokenCalls).toBe(0);
  });

  it('returns the direct M3-style 422 feasibility body before token generation or writes', async () => {
    const memory = createMemoryCompletionStore();
    const idGenerator = makeIdGenerator();
    let tokenCalls = 0;
    const handlers = makeHandlers(memory.store, {
      generateParticipantId: idGenerator.fn,
      createInviteToken(secret) {
        tokenCalls += 1;
        return createInviteToken(secret);
      },
    });
    const infeasiblePayload = {
      ...basePayload(),
      excludeMode: 'manual',
      exclusions: [
        { giverId: 'p1', excludedId: 'organiser', direction: 'one_way' },
        { giverId: 'p1', excludedId: 'p2', direction: 'one_way' },
        { giverId: 'p1', excludedId: 'p3', direction: 'one_way' },
      ],
    };

    const response = await handlers.complete(makeRequest(infeasiblePayload));
    const body = await response.json();

    expect(response.status).toBe(422);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(body).toEqual({
      feasible: false,
      reason: expect.any(String),
      code: 'INFEASIBLE',
      bottleneck: { giverIds: ['p1'], allowedReceiverIds: [] },
    });
    const text = JSON.stringify(body);
    expect(text).not.toContain('inviteUrl');
    expect(text).not.toContain('assignments');
    expect(text).not.toContain(INVITE_SECRET);
    expect(memory.getCompleteCalls()).toBe(0);
    expect(idGenerator.getCount()).toBe(0);
    expect(tokenCalls).toBe(0);
    expect(drawMocks.generateAssignments).not.toHaveBeenCalled();
  });

  it('rejects invalid application origins and token secrets before generating tokens or writes', async () => {
    const invalidOriginMemory = createMemoryCompletionStore();
    const invalidOriginIds = makeIdGenerator();
    let invalidOriginTokenCalls = 0;
    const invalidOriginHandlers = makeHandlers(invalidOriginMemory.store, {
      appOrigin: 'https://planner.example.test/path',
      generateParticipantId: invalidOriginIds.fn,
      createInviteToken(secret) {
        invalidOriginTokenCalls += 1;
        return createInviteToken(secret);
      },
    });

    const invalidOriginResponse = await invalidOriginHandlers.complete(makeRequest());
    expect(invalidOriginResponse.status).toBe(500);
    expect(invalidOriginResponse.headers.get('cache-control')).toBe('private, no-store');
    expect((await invalidOriginResponse.json()).error.code).toBe('INTERNAL_ERROR');
    expect(invalidOriginMemory.getCompleteCalls()).toBe(0);
    expect(invalidOriginIds.getCount()).toBe(0);
    expect(invalidOriginTokenCalls).toBe(0);

    const invalidSecretMemory = createMemoryCompletionStore();
    const invalidSecretIds = makeIdGenerator();
    let invalidSecretTokenCalls = 0;
    const invalidSecretHandlers = makeHandlers(invalidSecretMemory.store, {
      inviteTokenSecret: 'too-short',
      generateParticipantId: invalidSecretIds.fn,
      createInviteToken(secret) {
        invalidSecretTokenCalls += 1;
        return createInviteToken(secret);
      },
    });

    const invalidSecretResponse = await invalidSecretHandlers.complete(makeRequest());
    expect(invalidSecretResponse.status).toBe(500);
    expect(invalidSecretResponse.headers.get('cache-control')).toBe('private, no-store');
    expect((await invalidSecretResponse.json()).error.code).toBe('INTERNAL_ERROR');
    expect(invalidSecretMemory.getCompleteCalls()).toBe(0);
    expect(invalidSecretIds.getCount()).toBe(0);
    expect(invalidSecretTokenCalls).toBe(0);
  });

  it('returns a generic 500 without leaking database or token details when persistence fails', async () => {
    const memory = createMemoryCompletionStore();
    memory.failNext('relation "participants" does not exist; secret-token-material');
    const handlers = makeHandlers(memory.store, {
      generateParticipantId: makeIdGenerator().fn,
    });

    const response = await handlers.complete(makeRequest());
    const body = await response.json();
    const text = JSON.stringify(body);

    expect(response.status).toBe(500);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(body).toEqual({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'The request could not be completed.',
      },
    });
    expect(text).not.toContain('participants');
    expect(text).not.toContain('secret-token-material');
    expect(text).not.toContain(INVITE_SECRET);
  });
});
