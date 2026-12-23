import { describe, expect, it, vi } from 'vitest';
import { createExclusionApiHandlers, MAX_EXCLUSION_REQUEST_BYTES } from '@/lib/exclusions/api';
import type { ExclusionStore, ReplaceExclusionsData } from '@/lib/exclusions/types';
import type { RateLimitStore } from '@/lib/auth/rate-limit';
import type { SessionUser } from '@/lib/auth/session';
import { checkFeasibility } from '@/lib/matching/feasibility';
import {
  canonicalizeExclusionRules,
  expandExclusionRules,
  reconstructExclusionRules,
  validateExclusionRules,
} from '@/lib/validation/exclusions';
import {
  MAX_EXCLUSION_RULES,
  updateExclusionsSchema,
  validateExclusionsSchema,
} from '@/lib/validation/schemas';

const drawMocks = vi.hoisted(() => ({ generateAssignments: vi.fn() }));
vi.mock('@/lib/matching/draw', () => drawMocks);

const OWNER_ID = '10000000-0000-4000-8000-000000000001';
const OTHER_OWNER_ID = '10000000-0000-4000-8000-000000000002';
const GROUP_A = '20000000-0000-4000-8000-000000000001';
const GROUP_B = '20000000-0000-4000-8000-000000000002';
const GROUP_DRAWN = '20000000-0000-4000-8000-000000000003';
const GROUP_ARCHIVED = '20000000-0000-4000-8000-000000000004';
const GROUP_WISHLIST = '20000000-0000-4000-8000-000000000005';
const P1 = '30000000-0000-4000-8000-000000000001';
const P2 = '30000000-0000-4000-8000-000000000002';
const P3 = '30000000-0000-4000-8000-000000000003';
const P4 = '30000000-0000-4000-8000-000000000004';
const P5 = '30000000-0000-4000-8000-000000000005';
const P6 = '30000000-0000-4000-8000-000000000006';
const UNKNOWN_PARTICIPANT = '30000000-0000-4000-8000-000000000099';
const APP_ORIGIN = 'https://planner.example.test';

type FakeGroupStatus = 'draft' | 'open' | 'drawn' | 'archived';
type FakeGroupType = 'draw' | 'wishlist_only';
type FakeExcludeMode = 'none' | 'manual';
type FakeExclusionSource = 'manual' | 'previous_draw';

interface FakeGroup {
  id: string;
  organiserUserId: string;
  status: FakeGroupStatus;
  type: FakeGroupType;
  excludeMode: FakeExcludeMode;
}

interface FakeParticipant {
  id: string;
  participatesInDraw: boolean;
  createdAt: Date;
}

interface FakeExclusionRow {
  groupId: string;
  giverId: string;
  excludedReceiverId: string;
  source: FakeExclusionSource;
}

function createMemoryExclusionStore() {
  const groups = new Map<string, FakeGroup>();
  const participants = new Map<string, FakeParticipant[]>();
  const exclusions = new Map<string, FakeExclusionRow[]>();
  let failure: string | null = null;
  let replaceCalls = 0;

  const store: ExclusionStore = {
    async getExclusions(groupId, organiserUserId) {
      const group = groups.get(groupId);
      if (!group || group.organiserUserId !== organiserUserId) {
        return { status: 'group_not_found' };
      }
      const manualRows = (exclusions.get(groupId) ?? [])
        .filter((row) => row.source === 'manual')
        .map((row) => ({ giverId: row.giverId, excludedReceiverId: row.excludedReceiverId }));
      return {
        status: 'found',
        excludeMode: group.excludeMode,
        rules: reconstructExclusionRules(manualRows),
      };
    },

    async replaceExclusions(groupId, organiserUserId, data: ReplaceExclusionsData) {
      replaceCalls += 1;
      if (failure) {
        const message = failure;
        failure = null;
        throw new Error(message);
      }
      const group = groups.get(groupId);
      if (!group || group.organiserUserId !== organiserUserId) {
        return { status: 'group_not_found' };
      }
      if (group.status !== 'draft' && group.status !== 'open') {
        return { status: 'group_not_editable' };
      }
      if (group.type === 'wishlist_only') {
        return { status: 'group_invalid_settings' };
      }

      const normalizedRules = data.rules.map((rule) => ({
        giverId: rule.giverId.trim().toLowerCase(),
        excludedId: rule.excludedId.trim().toLowerCase(),
        direction: rule.direction,
      }));
      if (data.excludeMode === 'none' && normalizedRules.length > 0) {
        return {
          status: 'invalid_rules',
          fieldErrors: { rules: ['Exclusions must be empty when excludeMode is none.'] },
        };
      }
      const issues = validateExclusionRules(normalizedRules);
      if (issues.length > 0) {
        const fieldErrors: Record<string, string[]> = {};
        for (const issue of issues) {
          const key = issue.ruleIndex !== undefined ? `rules.${issue.ruleIndex}` : 'rules';
          fieldErrors[key] = [...(fieldErrors[key] ?? []), issue.message];
        }
        return { status: 'invalid_rules', fieldErrors };
      }

      const activeParticipants = (participants.get(groupId) ?? [])
        .filter((participant) => participant.participatesInDraw)
        .slice()
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
      const activeIds = activeParticipants.map((participant) => participant.id.toLowerCase());
      const activeSet = new Set(activeIds);
      const membershipErrors: Record<string, string[]> = {};
      normalizedRules.forEach((rule, index) => {
        const message =
          'Exclusion references a participant who is not an active drawer in this group.';
        if (!activeSet.has(rule.giverId)) {
          membershipErrors[`rules.${index}.giverId`] = [message];
        }
        if (!activeSet.has(rule.excludedId)) {
          membershipErrors[`rules.${index}.excludedId`] = [message];
        }
      });
      if (Object.keys(membershipErrors).length > 0) {
        return { status: 'invalid_rules', fieldErrors: membershipErrors };
      }

      const feasibility = checkFeasibility({
        participantIds: activeIds,
        exclusions: normalizedRules,
      });
      if (!feasibility.feasible) {
        return { status: 'infeasible', result: feasibility };
      }

      const existing = exclusions.get(groupId) ?? [];
      const preserved = existing.filter((row) => row.source !== 'manual');
      const inserted = expandExclusionRules(normalizedRules).map((row) => ({
        groupId,
        giverId: row.giverId,
        excludedReceiverId: row.excludedReceiverId,
        source: 'manual' as const,
      }));
      exclusions.set(groupId, [...preserved, ...inserted]);
      groups.set(groupId, { ...group, excludeMode: data.excludeMode });
      return {
        status: 'updated',
        rules: canonicalizeExclusionRules(normalizedRules),
      };
    },
  };

  let sequence = 0;
  function nextDate(): Date {
    sequence += 1;
    return new Date(Date.UTC(2026, 0, 1, 0, 0, sequence));
  }

  return {
    store,
    groups,
    participants,
    exclusions,
    addGroup(
      id: string,
      overrides: Partial<
        Pick<FakeGroup, 'organiserUserId' | 'status' | 'type' | 'excludeMode'>
      > = {},
    ) {
      groups.set(id, {
        id,
        organiserUserId: overrides.organiserUserId ?? OWNER_ID,
        status: overrides.status ?? 'open',
        type: overrides.type ?? 'draw',
        excludeMode: overrides.excludeMode ?? 'none',
      });
    },
    addParticipant(groupId: string, id: string, participatesInDraw = true): FakeParticipant {
      const participant: FakeParticipant = {
        id,
        participatesInDraw,
        createdAt: nextDate(),
      };
      participants.set(groupId, [...(participants.get(groupId) ?? []), participant]);
      return participant;
    },
    addExclusion(groupId: string, row: Omit<FakeExclusionRow, 'groupId'>) {
      exclusions.set(groupId, [...(exclusions.get(groupId) ?? []), { groupId, ...row }]);
    },
    failNextReplace(message: string) {
      failure = message;
    },
    getReplaceCalls() {
      return replaceCalls;
    },
  };
}

function createMemoryRateLimitStore(): RateLimitStore {
  const entries = new Map<string, { count: number; windowResetAt: Date }>();
  return {
    async increment(key, windowSeconds, now) {
      const existing = entries.get(key);
      if (!existing || existing.windowResetAt.getTime() <= now.getTime()) {
        const next = { count: 1, windowResetAt: new Date(now.getTime() + windowSeconds * 1000) };
        entries.set(key, next);
        return { ...next };
      }
      const next = { count: existing.count + 1, windowResetAt: existing.windowResetAt };
      entries.set(key, next);
      return { ...next };
    },
    async releaseOne(key, now) {
      const existing = entries.get(key);
      if (existing && existing.windowResetAt.getTime() > now.getTime()) {
        entries.set(key, { ...existing, count: Math.max(existing.count - 1, 0) });
      }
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
    rawBody?: string;
    origin?: string;
    headers?: Record<string, string>;
  } = {},
) {
  const headers = new Headers(options.headers);
  if (options.body !== undefined || options.rawBody !== undefined) {
    headers.set('content-type', 'application/json');
  }
  if (options.origin !== undefined) headers.set('origin', options.origin);
  return new Request(url, {
    method: options.method ?? 'GET',
    headers,
    ...(options.body !== undefined
      ? { body: JSON.stringify(options.body) }
      : options.rawBody !== undefined
        ? { body: options.rawBody }
        : {}),
  });
}

function makeHandlers(
  store: ExclusionStore,
  options: {
    user?: SessionUser | null;
    authenticate?: (request: Request) => Promise<SessionUser | null>;
    rateLimitStore?: RateLimitStore;
    validationRateLimit?: { limit: number; windowSeconds: number };
    trustedProxyHops?: number;
    now?: () => Date;
  } = {},
) {
  const user = options.user === undefined ? makeUser() : options.user;
  return createExclusionApiHandlers({
    store,
    appOrigin: APP_ORIGIN,
    authenticate: options.authenticate ?? (async () => user),
    rateLimitStore: options.rateLimitStore ?? createMemoryRateLimitStore(),
    validationRateLimit: options.validationRateLimit,
    trustedProxyHops: options.trustedProxyHops,
    now: options.now,
  });
}

function validateUrl() {
  return `${APP_ORIGIN}/api/groups/validate-exclusions`;
}

function exclusionsUrl(groupId: string) {
  return `${APP_ORIGIN}/api/groups/${groupId}/exclusions`;
}

function seedDrawGroup(
  memory: ReturnType<typeof createMemoryExclusionStore>,
  groupId = GROUP_A,
  status: FakeGroupStatus = 'open',
) {
  memory.addGroup(groupId, { status });
  for (const id of [P1, P2, P3, P4]) memory.addParticipant(groupId, id);
}

describe('public exclusion feasibility validation endpoint', () => {
  it('accepts arbitrary opaque IDs and returns feasible without requiring auth or persistence', async () => {
    const memory = createMemoryExclusionStore();
    let authCalls = 0;
    const handlers = makeHandlers(memory.store, {
      authenticate: async () => {
        authCalls += 1;
        return null;
      },
    });

    const response = await handlers.validate(
      makeRequest(validateUrl(), {
        method: 'POST',
        origin: APP_ORIGIN,
        body: {
          participantIds: ['p1', 'p2', 'p3', 'p4'],
          exclusions: [{ giverId: 'p1', excludedId: 'p2', direction: 'mutual' }],
        },
      }),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(body).toEqual({ feasible: true });
    expect(authCalls).toBe(0);
    expect(memory.getReplaceCalls()).toBe(0);
    expect(drawMocks.generateAssignments).not.toHaveBeenCalled();
    expect(JSON.stringify(body)).not.toContain('assignments');
  });

  it('returns 422 with reason, code, and bottleneck only when available for impossible graphs', async () => {
    const memory = createMemoryExclusionStore();
    const handlers = makeHandlers(memory.store, { user: null });

    const response = await handlers.validate(
      makeRequest(validateUrl(), {
        method: 'POST',
        origin: APP_ORIGIN,
        body: {
          participantIds: ['p1', 'p2', 'p3', 'p4'],
          exclusions: [
            { giverId: 'p1', excludedId: 'p2', direction: 'one_way' },
            { giverId: 'p1', excludedId: 'p3', direction: 'one_way' },
            { giverId: 'p1', excludedId: 'p4', direction: 'one_way' },
          ],
        },
      }),
    );
    const body = await response.json();

    expect(response.status).toBe(422);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(body).toEqual({
      feasible: false,
      reason: expect.any(String),
      code: 'INFEASIBLE',
      bottleneck: { giverIds: ['p1'], allowedReceiverIds: [] },
    });
    expect(body.reason).toContain('p1');
    expect(body.participantCount).toBeUndefined();
    expect(body.maxMatchingSize).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain('assignments');
    expect(drawMocks.generateAssignments).not.toHaveBeenCalled();
  });

  it('rejects malformed JSON, strict-schema violations, duplicate/invalid rules, and unknown participants', async () => {
    const handlers = makeHandlers(createMemoryExclusionStore().store);

    const malformed = await handlers.validate(
      makeRequest(validateUrl(), {
        method: 'POST',
        origin: APP_ORIGIN,
        rawBody: '{"participantIds":',
      }),
    );
    expect(malformed.status).toBe(400);
    expect((await malformed.json()).error.code).toBe('INVALID_JSON');
    expect(malformed.headers.get('cache-control')).toBe('private, no-store');

    const invalidPayloads: Array<{ body: unknown; field?: string }> = [
      {
        body: { participantIds: ['p1', 'p2', 'p3'], exclusions: [], unexpected: true },
      },
      { body: { participantIds: ['p1', 'p1', 'p3'], exclusions: [] }, field: 'participantIds.1' },
      {
        body: {
          participantIds: ['p1', 'p2', 'p3', 'p4'],
          exclusions: [{ giverId: 'p1', excludedId: 'p1', direction: 'mutual' }],
        },
      },
      {
        body: {
          participantIds: ['p1', 'p2', 'p3', 'p4'],
          exclusions: [{ giverId: 'p1', excludedId: 'p2', direction: 'both' }],
        },
      },
      {
        body: {
          participantIds: ['p1', 'p2', 'p3', 'p4'],
          exclusions: [{ giverId: 'p1', excludedId: 'ghost' }],
        },
      },
      {
        body: {
          participantIds: ['p1', 'p2', 'p3'],
          exclusions: [{ giverId: 'p1', excludedId: 'p2' }],
        },
        field: 'exclusions',
      },
      {
        body: {
          participantIds: ['p1', 'p2', 'p3', 'p4'],
          exclusions: [
            { giverId: 'p1', excludedId: 'p2', direction: 'mutual' },
            { giverId: 'p2', excludedId: 'p1', direction: 'mutual' },
          ],
        },
      },
      {
        body: {
          participantIds: ['p1', 'p2', 'p3', 'p4'],
          exclusions: [
            { giverId: 'p1', excludedId: 'p2', direction: 'mutual' },
            { giverId: 'p1', excludedId: 'p2', direction: 'one_way' },
          ],
        },
      },
      {
        body: {
          participantIds: ['p1', 'p2', 'p3', 'p4'],
          exclusions: [{ giverId: 'p1', excludedId: 'p2', extra: 'no' }],
        },
      },
    ];

    for (const payload of invalidPayloads) {
      const response = await handlers.validate(
        makeRequest(validateUrl(), {
          method: 'POST',
          origin: APP_ORIGIN,
          body: payload.body,
        }),
      );
      expect(response.status, JSON.stringify(payload.body)).toBe(400);
      const body = await response.json();
      expect(body.error.code).toBe('VALIDATION_ERROR');
      expect(body.error.fieldErrors).toBeDefined();
      if (payload.field) expect(body.error.fieldErrors[payload.field]).toBeDefined();
    }
  });

  it('rejects request bodies and rule arrays above the configured bounds', async () => {
    const handlers = makeHandlers(createMemoryExclusionStore().store);

    const oversizedBody = await handlers.validate(
      makeRequest(validateUrl(), {
        method: 'POST',
        origin: APP_ORIGIN,
        rawBody: JSON.stringify({ padding: 'x'.repeat(1024 * 1024) }),
      }),
    );
    expect(oversizedBody.status).toBe(400);
    const oversizedBodyJson = await oversizedBody.json();
    expect(oversizedBodyJson.error.code).toBe('VALIDATION_ERROR');
    expect(oversizedBodyJson.error.fieldErrors._root).toBeDefined();

    const sparseIds = Array.from({ length: 4 }, (_, index) => `p${index + 1}`);
    const tooManyRules = Array.from({ length: MAX_EXCLUSION_RULES + 1 }, () => ({
      giverId: 'p1',
      excludedId: 'p2',
      direction: 'mutual' as const,
    }));
    expect(
      validateExclusionsSchema.safeParse({
        participantIds: sparseIds,
        exclusions: tooManyRules,
      }).success,
    ).toBe(false);

    const invalidUpdate = updateExclusionsSchema.safeParse({
      excludeMode: 'none',
      rules: [{ giverId: 'p1', excludedId: 'p2', direction: 'mutual' }],
    });
    expect(invalidUpdate.success).toBe(false);
    if (!invalidUpdate.success) {
      expect(invalidUpdate.error.issues.some((issue) => issue.path[0] === 'rules')).toBe(true);
    }
    expect(
      updateExclusionsSchema.safeParse({ excludeMode: 'manual', rules: [], extra: true }).success,
    ).toBe(false);
  });

  it('cancels an oversized streamed request without Content-Length as soon as it exceeds the limit', async () => {
    const handlers = makeHandlers(createMemoryExclusionStore().store);
    const chunkBytes = 64 * 1024;
    const totalChunks = 40;
    let nextChunk = 0;
    let canceled = false;
    const chunk = new Uint8Array(chunkBytes).fill(0x78);
    const body = new ReadableStream<Uint8Array>(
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
    const request = new Request(validateUrl(), {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: APP_ORIGIN },
      body,
      duplex: 'half',
    } as RequestInit & { duplex: 'half' });
    expect(request.headers.get('content-length')).toBeNull();

    const response = await handlers.validate(request);
    const json = await response.json();

    expect(response.status).toBe(400);
    expect(json.error.code).toBe('VALIDATION_ERROR');
    expect(json.error.fieldErrors._root).toBeDefined();
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(canceled).toBe(true);
    // 16 chunks equal exactly 1 MiB; the 17th exceeds the limit and must stop the read.
    expect(nextChunk).toBeLessThanOrEqual(18);
  });

  it('accepts a streamed request just below the byte limit without Content-Length', async () => {
    const handlers = makeHandlers(createMemoryExclusionStore().store);
    const base = JSON.stringify({
      participantIds: ['p1', 'p2', 'p3', 'p4'],
      exclusions: [],
    });
    const baseBytes = new TextEncoder().encode(base).byteLength;
    const payloadBytes = new TextEncoder().encode(
      `${base}${' '.repeat(MAX_EXCLUSION_REQUEST_BYTES - baseBytes - 1)}`,
    );
    expect(payloadBytes.byteLength).toBe(MAX_EXCLUSION_REQUEST_BYTES - 1);

    const chunks: Uint8Array[] = [];
    for (let offset = 0; offset < payloadBytes.byteLength; offset += 4096) {
      chunks.push(payloadBytes.slice(offset, offset + 4096));
    }
    let chunkIndex = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        const next = chunks[chunkIndex];
        chunkIndex += 1;
        if (next) controller.enqueue(next);
        else controller.close();
      },
    });
    const request = new Request(validateUrl(), {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: APP_ORIGIN },
      body,
      duplex: 'half',
    } as RequestInit & { duplex: 'half' });
    expect(request.headers.get('content-length')).toBeNull();

    const response = await handlers.validate(request);
    const json = await response.json();

    expect(response.status).toBe(200);
    expect(json).toEqual({ feasible: true });
    expect(response.headers.get('cache-control')).toBe('private, no-store');
  });

  it('rate limits public validation with Retry-After and resets after the window', async () => {
    const rateLimitStore = createMemoryRateLimitStore();
    let current = new Date('2026-12-22T12:00:00.000Z');
    const handlers = makeHandlers(createMemoryExclusionStore().store, {
      rateLimitStore,
      validationRateLimit: { limit: 2, windowSeconds: 60 },
      now: () => current,
    });
    const request = () =>
      makeRequest(validateUrl(), {
        method: 'POST',
        origin: APP_ORIGIN,
        body: { participantIds: ['p1', 'p2', 'p3'], exclusions: [] },
      });

    expect((await handlers.validate(request())).status).toBe(200);
    expect((await handlers.validate(request())).status).toBe(200);

    const limited = await handlers.validate(request());
    const limitedBody = await limited.json();
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toBe('60');
    expect(limited.headers.get('cache-control')).toBe('private, no-store');
    expect(limitedBody.error.code).toBe('RATE_LIMITED');
    expect(limitedBody.retryAfterSeconds).toBe(60);

    current = new Date('2026-12-22T12:01:01.000Z');
    expect((await handlers.validate(request())).status).toBe(200);
  });

  it('isolates trusted-proxy client buckets and rejects cross-origin requests before consuming quota', async () => {
    const rateLimitStore = createMemoryRateLimitStore();
    const handlers = makeHandlers(createMemoryExclusionStore().store, {
      rateLimitStore,
      trustedProxyHops: 1,
      validationRateLimit: { limit: 1, windowSeconds: 60 },
      now: () => new Date('2026-12-22T12:00:00.000Z'),
    });
    const body = { participantIds: ['p1', 'p2', 'p3'], exclusions: [] };

    const crossOrigin = await handlers.validate(
      makeRequest(validateUrl(), {
        method: 'POST',
        origin: 'https://attacker.example',
        body,
      }),
    );
    expect(crossOrigin.status).toBe(403);
    expect((await crossOrigin.json()).error.code).toBe('FORBIDDEN_ORIGIN');

    const firstIp = await handlers.validate(
      makeRequest(validateUrl(), {
        method: 'POST',
        origin: APP_ORIGIN,
        headers: { 'x-forwarded-for': '203.0.113.10' },
        body,
      }),
    );
    expect(firstIp.status).toBe(200);

    const secondIp = await handlers.validate(
      makeRequest(validateUrl(), {
        method: 'POST',
        origin: APP_ORIGIN,
        headers: { 'x-forwarded-for': '203.0.113.11' },
        body,
      }),
    );
    expect(secondIp.status).toBe(200);

    const limitedSameIp = await handlers.validate(
      makeRequest(validateUrl(), {
        method: 'POST',
        origin: APP_ORIGIN,
        headers: { 'x-forwarded-for': '203.0.113.10' },
        body,
      }),
    );
    expect(limitedSameIp.status).toBe(429);
  });
});

describe('organiser exclusion replacement endpoint', () => {
  it('supports mutual exclusions, default direction, deterministic sorting, and draft/open groups', async () => {
    const memory = createMemoryExclusionStore();
    memory.addGroup(GROUP_A, { status: 'draft' });
    memory.addGroup(GROUP_B, { status: 'open' });
    for (const groupId of [GROUP_A, GROUP_B]) {
      for (const id of [P1, P2, P3, P4]) memory.addParticipant(groupId, id);
    }
    const handlers = makeHandlers(memory.store);

    for (const groupId of [GROUP_A, GROUP_B]) {
      const response = await handlers.replace(
        makeRequest(exclusionsUrl(groupId), {
          method: 'PUT',
          origin: APP_ORIGIN,
          body: {
            excludeMode: 'manual',
            rules: [
              { giverId: P2, excludedId: P4 },
              { giverId: P1, excludedId: P3, direction: 'mutual' },
            ],
          },
        }),
        groupId,
      );
      const body = await response.json();
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      expect(body).toEqual({
        feasible: true,
        rules: [
          { giverId: P1, excludedId: P3, direction: 'mutual' },
          { giverId: P2, excludedId: P4, direction: 'mutual' },
        ],
      });
      expect(memory.groups.get(groupId)?.excludeMode).toBe('manual');
      expect(memory.exclusions.get(groupId)).toEqual([
        { groupId, giverId: P1, excludedReceiverId: P3, source: 'manual' },
        { groupId, giverId: P2, excludedReceiverId: P4, source: 'manual' },
        { groupId, giverId: P3, excludedReceiverId: P1, source: 'manual' },
        { groupId, giverId: P4, excludedReceiverId: P2, source: 'manual' },
      ]);
    }
  });

  it('supports one-way rules, uppercase UUID normalization, and canonicalises opposite one-way rules', async () => {
    const memory = createMemoryExclusionStore();
    seedDrawGroup(memory);
    const handlers = makeHandlers(memory.store);

    const oneWay = await handlers.replace(
      makeRequest(exclusionsUrl(GROUP_A), {
        method: 'PUT',
        origin: APP_ORIGIN,
        body: {
          excludeMode: 'manual',
          rules: [
            {
              giverId: P1.toUpperCase(),
              excludedId: P2.toUpperCase(),
              direction: 'one_way',
            },
          ],
        },
      }),
      GROUP_A,
    );
    expect(oneWay.status).toBe(200);
    expect(await oneWay.json()).toEqual({
      feasible: true,
      rules: [{ giverId: P1, excludedId: P2, direction: 'one_way' }],
    });
    expect(memory.exclusions.get(GROUP_A)).toEqual([
      { groupId: GROUP_A, giverId: P1, excludedReceiverId: P2, source: 'manual' },
    ]);

    const opposite = await handlers.replace(
      makeRequest(exclusionsUrl(GROUP_A), {
        method: 'PUT',
        origin: APP_ORIGIN,
        body: {
          excludeMode: 'manual',
          rules: [
            { giverId: P2, excludedId: P1, direction: 'one_way' },
            { giverId: P1.toUpperCase(), excludedId: P2.toUpperCase(), direction: 'one_way' },
          ],
        },
      }),
      GROUP_A,
    );
    expect(opposite.status).toBe(200);
    expect(await opposite.json()).toEqual({
      feasible: true,
      rules: [{ giverId: P1, excludedId: P2, direction: 'mutual' }],
    });
    expect(memory.exclusions.get(GROUP_A)).toEqual([
      { groupId: GROUP_A, giverId: P1, excludedReceiverId: P2, source: 'manual' },
      { groupId: GROUP_A, giverId: P2, excludedReceiverId: P1, source: 'manual' },
    ]);
  });

  it('replaces only manual rows, preserves previous_draw rows, and clears manual rows with none', async () => {
    const memory = createMemoryExclusionStore();
    seedDrawGroup(memory);
    memory.addExclusion(GROUP_A, {
      giverId: P1,
      excludedReceiverId: P2,
      source: 'manual',
    });
    memory.addExclusion(GROUP_A, {
      giverId: P3,
      excludedReceiverId: P4,
      source: 'previous_draw',
    });
    memory.groups.set(GROUP_A, { ...memory.groups.get(GROUP_A)!, excludeMode: 'manual' });
    const handlers = makeHandlers(memory.store);

    const replaced = await handlers.replace(
      makeRequest(exclusionsUrl(GROUP_A), {
        method: 'PUT',
        origin: APP_ORIGIN,
        body: {
          excludeMode: 'manual',
          rules: [{ giverId: P1, excludedId: P3, direction: 'one_way' }],
        },
      }),
      GROUP_A,
    );
    expect(replaced.status).toBe(200);
    expect(memory.exclusions.get(GROUP_A)).toEqual([
      { groupId: GROUP_A, giverId: P3, excludedReceiverId: P4, source: 'previous_draw' },
      { groupId: GROUP_A, giverId: P1, excludedReceiverId: P3, source: 'manual' },
    ]);

    const cleared = await handlers.replace(
      makeRequest(exclusionsUrl(GROUP_A), {
        method: 'PUT',
        origin: APP_ORIGIN,
        body: { excludeMode: 'none', rules: [] },
      }),
      GROUP_A,
    );
    expect(cleared.status).toBe(200);
    expect(await cleared.json()).toEqual({ feasible: true, rules: [] });
    expect(memory.groups.get(GROUP_A)?.excludeMode).toBe('none');
    expect(memory.exclusions.get(GROUP_A)).toEqual([
      { groupId: GROUP_A, giverId: P3, excludedReceiverId: P4, source: 'previous_draw' },
    ]);
  });

  it('rejects none with non-empty rules and invalid rule combinations without writing', async () => {
    const memory = createMemoryExclusionStore();
    seedDrawGroup(memory);
    memory.addExclusion(GROUP_A, {
      giverId: P1,
      excludedReceiverId: P2,
      source: 'manual',
    });
    const handlers = makeHandlers(memory.store);
    const before = structuredClone(memory.exclusions.get(GROUP_A));

    const noneWithRules = await handlers.replace(
      makeRequest(exclusionsUrl(GROUP_A), {
        method: 'PUT',
        origin: APP_ORIGIN,
        body: {
          excludeMode: 'none',
          rules: [{ giverId: P1, excludedId: P3, direction: 'mutual' }],
        },
      }),
      GROUP_A,
    );
    expect(noneWithRules.status).toBe(400);
    const noneWithRulesBody = await noneWithRules.json();
    expect(noneWithRulesBody.error.code).toBe('VALIDATION_ERROR');
    expect(noneWithRulesBody.error.fieldErrors.rules).toBeDefined();

    const invalidRules: unknown[] = [
      [{ giverId: P1, excludedId: P1, direction: 'mutual' }],
      [
        { giverId: P1, excludedId: P2, direction: 'mutual' },
        { giverId: P2, excludedId: P1, direction: 'mutual' },
      ],
      [
        { giverId: P1, excludedId: P2, direction: 'mutual' },
        { giverId: P1, excludedId: P2, direction: 'one_way' },
      ],
      [{ giverId: P1, excludedId: P2, direction: 'both' }],
      [{ giverId: P1, excludedId: P2, direction: 'mutual', extra: 'no' }],
    ];
    for (const rules of invalidRules) {
      const response = await handlers.replace(
        makeRequest(exclusionsUrl(GROUP_A), {
          method: 'PUT',
          origin: APP_ORIGIN,
          body: { excludeMode: 'manual', rules },
        }),
        GROUP_A,
      );
      expect(response.status).toBe(400);
      expect((await response.json()).error.code).toBe('VALIDATION_ERROR');
    }

    expect(memory.exclusions.get(GROUP_A)).toEqual(before);
  });

  it('rejects inactive, foreign, and unknown participants without leaking membership or changing state', async () => {
    const memory = createMemoryExclusionStore();
    seedDrawGroup(memory);
    memory.groups.set(GROUP_A, { ...memory.groups.get(GROUP_A)!, excludeMode: 'manual' });
    memory.addExclusion(GROUP_A, {
      giverId: P1,
      excludedReceiverId: P2,
      source: 'manual',
    });
    memory.addGroup(GROUP_B, { organiserUserId: OTHER_OWNER_ID });
    memory.addParticipant(GROUP_A, P5, false);
    memory.addParticipant(GROUP_B, P6);
    const handlers = makeHandlers(memory.store);
    const before = structuredClone(memory.exclusions.get(GROUP_A));

    const cases: Array<{ body: unknown; field: string }> = [
      {
        body: {
          excludeMode: 'manual',
          rules: [{ giverId: P5, excludedId: P1, direction: 'one_way' }],
        },
        field: 'rules.0.giverId',
      },
      {
        body: {
          excludeMode: 'manual',
          rules: [{ giverId: P1, excludedId: P5, direction: 'one_way' }],
        },
        field: 'rules.0.excludedId',
      },
      {
        body: {
          excludeMode: 'manual',
          rules: [{ giverId: P6, excludedId: P1, direction: 'one_way' }],
        },
        field: 'rules.0.giverId',
      },
      {
        body: {
          excludeMode: 'manual',
          rules: [{ giverId: UNKNOWN_PARTICIPANT, excludedId: P1, direction: 'one_way' }],
        },
        field: 'rules.0.giverId',
      },
    ];

    for (const testCase of cases) {
      const response = await handlers.replace(
        makeRequest(exclusionsUrl(GROUP_A), {
          method: 'PUT',
          origin: APP_ORIGIN,
          body: testCase.body,
        }),
        GROUP_A,
      );
      expect(response.status).toBe(400);
      const body = await response.json();
      expect(body.error.code).toBe('VALIDATION_ERROR');
      expect(body.error.fieldErrors[testCase.field]).toBeDefined();
      expect(JSON.stringify(body)).not.toContain('GROUP_B');
      expect(JSON.stringify(body)).not.toContain('foreign');
    }

    expect(memory.exclusions.get(GROUP_A)).toEqual(before);
    expect(memory.getReplaceCalls()).toBe(cases.length);
  });

  it('rejects wishlist-only groups and drawn/archived groups with the required codes', async () => {
    const memory = createMemoryExclusionStore();
    seedDrawGroup(memory);
    memory.addGroup(GROUP_WISHLIST, { type: 'wishlist_only', status: 'open' });
    memory.addParticipant(GROUP_WISHLIST, P1);
    memory.addParticipant(GROUP_WISHLIST, P2);
    memory.addParticipant(GROUP_WISHLIST, P3);
    memory.addGroup(GROUP_DRAWN, { status: 'drawn' });
    memory.addParticipant(GROUP_DRAWN, P1);
    memory.addGroup(GROUP_ARCHIVED, { status: 'archived' });
    memory.addParticipant(GROUP_ARCHIVED, P1);
    const handlers = makeHandlers(memory.store);
    const body = { excludeMode: 'manual', rules: [] };

    const wishlist = await handlers.replace(
      makeRequest(exclusionsUrl(GROUP_WISHLIST), {
        method: 'PUT',
        origin: APP_ORIGIN,
        body,
      }),
      GROUP_WISHLIST,
    );
    expect(wishlist.status).toBe(400);
    expect((await wishlist.json()).error.code).toBe('GROUP_INVALID_SETTINGS');

    for (const groupId of [GROUP_DRAWN, GROUP_ARCHIVED]) {
      const response = await handlers.replace(
        makeRequest(exclusionsUrl(groupId), {
          method: 'PUT',
          origin: APP_ORIGIN,
          body,
        }),
        groupId,
      );
      expect(response.status).toBe(409);
      expect((await response.json()).error.code).toBe('GROUP_NOT_EDITABLE');
    }
    expect(memory.groups.get(GROUP_WISHLIST)?.excludeMode).toBe('none');
  });

  it('enforces authentication, same-origin, ownership, and group ID validation', async () => {
    const memory = createMemoryExclusionStore();
    seedDrawGroup(memory);
    memory.addGroup(GROUP_B, { organiserUserId: OTHER_OWNER_ID });
    memory.addParticipant(GROUP_B, P1);
    const body = { excludeMode: 'none', rules: [] };
    const handlers = makeHandlers(memory.store);

    const unauthenticated = await makeHandlers(memory.store, { user: null }).replace(
      makeRequest(exclusionsUrl(GROUP_A), {
        method: 'PUT',
        origin: APP_ORIGIN,
        body,
      }),
      GROUP_A,
    );
    expect(unauthenticated.status).toBe(401);
    expect((await unauthenticated.json()).error.code).toBe('UNAUTHENTICATED');

    const crossOrigin = await handlers.replace(
      makeRequest(exclusionsUrl(GROUP_A), {
        method: 'PUT',
        origin: 'https://attacker.example',
        body,
      }),
      GROUP_A,
    );
    expect(crossOrigin.status).toBe(403);
    expect((await crossOrigin.json()).error.code).toBe('FORBIDDEN_ORIGIN');

    const foreignGroup = await handlers.replace(
      makeRequest(exclusionsUrl(GROUP_B), {
        method: 'PUT',
        origin: APP_ORIGIN,
        body,
      }),
      GROUP_B,
    );
    expect(foreignGroup.status).toBe(404);
    expect((await foreignGroup.json()).error.code).toBe('GROUP_NOT_FOUND');

    const invalidGroup = await handlers.replace(
      makeRequest(exclusionsUrl('not-a-uuid'), {
        method: 'PUT',
        origin: APP_ORIGIN,
        body,
      }),
      'not-a-uuid',
    );
    expect(invalidGroup.status).toBe(400);
    expect((await invalidGroup.json()).error.code).toBe('INVALID_GROUP_ID');

    const invalidJson = await handlers.replace(
      makeRequest(exclusionsUrl(GROUP_A), {
        method: 'PUT',
        origin: APP_ORIGIN,
        rawBody: 'not-json',
      }),
      GROUP_A,
    );
    expect(invalidJson.status).toBe(400);
    expect((await invalidJson.json()).error.code).toBe('INVALID_JSON');
    // Only the foreign-group attempt reached the store; rejected auth, origin,
    // group ID, and JSON requests never invoke it.
    expect(memory.getReplaceCalls()).toBe(1);
  });

  it('returns 422 on infeasible rules and leaves existing rules and mode untouched', async () => {
    const memory = createMemoryExclusionStore();
    seedDrawGroup(memory);
    memory.groups.set(GROUP_A, { ...memory.groups.get(GROUP_A)!, excludeMode: 'manual' });
    memory.addExclusion(GROUP_A, {
      giverId: P1,
      excludedReceiverId: P2,
      source: 'manual',
    });
    const handlers = makeHandlers(memory.store);

    const response = await handlers.replace(
      makeRequest(exclusionsUrl(GROUP_A), {
        method: 'PUT',
        origin: APP_ORIGIN,
        body: {
          excludeMode: 'manual',
          rules: [
            { giverId: P1, excludedId: P2, direction: 'one_way' },
            { giverId: P1, excludedId: P3, direction: 'one_way' },
            { giverId: P1, excludedId: P4, direction: 'one_way' },
          ],
        },
      }),
      GROUP_A,
    );
    const body = await response.json();
    expect(response.status).toBe(422);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(body).toEqual({
      feasible: false,
      reason: expect.any(String),
      code: 'INFEASIBLE',
      bottleneck: { giverIds: [P1], allowedReceiverIds: [] },
    });
    expect(memory.groups.get(GROUP_A)?.excludeMode).toBe('manual');
    expect(memory.exclusions.get(GROUP_A)).toEqual([
      { groupId: GROUP_A, giverId: P1, excludedReceiverId: P2, source: 'manual' },
    ]);

    const threeDrawers = createMemoryExclusionStore();
    threeDrawers.addGroup(GROUP_A);
    for (const id of [P1, P2, P3]) threeDrawers.addParticipant(GROUP_A, id);
    const tooSmall = await makeHandlers(threeDrawers.store).replace(
      makeRequest(exclusionsUrl(GROUP_A), {
        method: 'PUT',
        origin: APP_ORIGIN,
        body: {
          excludeMode: 'manual',
          rules: [{ giverId: P1, excludedId: P2, direction: 'mutual' }],
        },
      }),
      GROUP_A,
    );
    expect(tooSmall.status).toBe(422);
    expect((await tooSmall.json()).code).toBe('EXCLUSIONS_NOT_ALLOWED_FOR_GROUP_SIZE');
    expect(threeDrawers.exclusions.get(GROUP_A)).toBeUndefined();
  });

  it('returns generic 500 errors for store failures without leaking database details', async () => {
    const memory = createMemoryExclusionStore();
    seedDrawGroup(memory);
    memory.failNextReplace('database constraint detail must not leak');
    const response = await makeHandlers(memory.store).replace(
      makeRequest(exclusionsUrl(GROUP_A), {
        method: 'PUT',
        origin: APP_ORIGIN,
        body: {
          excludeMode: 'manual',
          rules: [{ giverId: P1, excludedId: P2, direction: 'mutual' }],
        },
      }),
      GROUP_A,
    );
    expect(response.status).toBe(500);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    const body = await response.json();
    expect(body).toEqual({
      error: { code: 'INTERNAL_ERROR', message: 'The request could not be completed.' },
    });
    expect(JSON.stringify(body)).not.toContain('database constraint');
  });
});
