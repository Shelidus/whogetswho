import { describe, expect, it } from 'vitest';
import {
  createInvitationApiHandlers,
  INVITATION_ACCEPT_RATE_LIMIT,
  INVITATION_RESOLVE_RATE_LIMIT,
  MAX_INVITATION_REQUEST_BYTES,
  type InvitationApiDependencies,
} from '@/lib/invitations/api';
import { acceptInvitation, resolveInvitation } from '@/lib/invitations/service';
import {
  InvitationServiceError,
  type InvitationAcceptOutcome,
  type InvitationLookupOutcome,
  type InvitationStore,
} from '@/lib/invitations/types';
import { hashInviteToken } from '@/lib/auth/tokens';
import type { RateLimitStore } from '@/lib/auth/rate-limit';
import type { SessionUser } from '@/lib/auth/session';

const APP_ORIGIN = 'https://planner.example.test';
const SECRET = 'i'.repeat(64);
const TOKEN = 'A'.repeat(43);
const TOKEN_B = 'B'.repeat(43);
const OWNER_ID = '10000000-0000-4000-8000-000000000001';

const GROUP_SUMMARY = {
  title: 'Office Secret Santa',
  type: 'draw' as const,
  status: 'open' as const,
  occasion: 'Secret Santa',
  eventDate: '2026-12-25',
  budgetMinor: 50000,
  currency: 'INR',
  description: 'Keep it fun!',
};

function participantSummary(inviteStatus: 'pending' | 'joined' | 'opened_reveal' = 'pending') {
  return { name: 'Sam', inviteStatus };
}

function createMemoryRateLimitStore() {
  const entries = new Map<string, { count: number; windowResetAt: Date }>();
  const keys: string[] = [];
  const store: RateLimitStore = {
    async increment(key, windowSeconds, now) {
      keys.push(key);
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
  return { store, keys };
}

function createMemoryInvitationStore(
  initialStatus: 'pending' | 'joined' | 'opened_reveal' = 'pending',
) {
  let found = true;
  let currentStatus = initialStatus;
  const lookupHashes: string[] = [];
  const acceptCalls: Array<{ tokenHash: string; user: { id: string; email: string } | null }> = [];
  let failLookup: Error | null = null;
  let failAccept: Error | null = null;

  const store: InvitationStore = {
    async findInvitationByTokenHash(tokenHash): Promise<InvitationLookupOutcome> {
      lookupHashes.push(tokenHash);
      if (failLookup) throw failLookup;
      if (!found) return { status: 'not_found' };
      return {
        status: 'found',
        group: GROUP_SUMMARY,
        participant: participantSummary(currentStatus),
      };
    },
    async acceptInvitationByTokenHash(tokenHash, user): Promise<InvitationAcceptOutcome> {
      acceptCalls.push({ tokenHash, user });
      if (failAccept) throw failAccept;
      if (!found) return { status: 'not_found' };
      if (currentStatus === 'pending') currentStatus = 'joined';
      return {
        status: 'accepted',
        group: GROUP_SUMMARY,
        participant: participantSummary(currentStatus),
      };
    },
  };

  return {
    store,
    lookupHashes,
    acceptCalls,
    setFound(value: boolean) {
      found = value;
    },
    setStatus(status: 'pending' | 'joined' | 'opened_reveal') {
      currentStatus = status;
    },
    failNextLookup(error: Error) {
      failLookup = error;
    },
    failNextAccept(error: Error) {
      failAccept = error;
    },
  };
}

function makeUser(): SessionUser {
  return {
    id: OWNER_ID,
    email: 'sam@example.com',
    displayName: 'Sam',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
  };
}

function makeRequest(
  action: 'resolve' | 'accept',
  options: {
    body?: unknown;
    rawBody?: string;
    origin?: string | null;
    headers?: Record<string, string>;
    token?: string;
  } = {},
) {
  const headers = new Headers(options.headers);
  const body =
    options.rawBody ??
    (options.body !== undefined
      ? JSON.stringify(options.body)
      : JSON.stringify({ token: options.token ?? TOKEN }));
  headers.set('content-type', 'application/json');
  if (options.origin !== null) headers.set('origin', options.origin ?? APP_ORIGIN);
  return new Request(`${APP_ORIGIN}/api/invitation/${action}`, {
    method: 'POST',
    headers,
    body,
  });
}

function makeHandlers(
  store: InvitationStore,
  options: {
    rateLimitStore?: RateLimitStore;
    authenticateOptional?: InvitationApiDependencies['authenticateOptional'];
    now?: () => Date;
  } = {},
) {
  const rateLimit = options.rateLimitStore
    ? { store: options.rateLimitStore }
    : createMemoryRateLimitStore();
  const handlers = createInvitationApiHandlers({
    store,
    appOrigin: APP_ORIGIN,
    inviteTokenSecret: SECRET,
    rateLimitStore: rateLimit.store,
    authenticateOptional: options.authenticateOptional ?? (async () => null),
    now: options.now ?? (() => new Date('2026-12-23T12:00:00.000Z')),
  });
  return { handlers, rateLimitKeys: 'keys' in rateLimit ? rateLimit.keys : [] };
}

describe('invitation resolve endpoint', () => {
  it('resolves via POST JSON body, hashes the token, and returns a safe projection', async () => {
    const memory = createMemoryInvitationStore('pending');
    const { handlers, rateLimitKeys } = makeHandlers(memory.store);

    const response = await handlers.resolve(makeRequest('resolve'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(body).toEqual({
      group: GROUP_SUMMARY,
      participant: { name: 'Sam', inviteStatus: 'pending' },
      canAccept: true,
    });
    const expectedHash = hashInviteToken(TOKEN, SECRET);
    expect(memory.lookupHashes).toEqual([expectedHash]);
    expect(memory.acceptCalls).toHaveLength(0);
    expect(rateLimitKeys).toEqual([`invitation:resolve:token:${expectedHash}`]);
    expect(rateLimitKeys[0]).not.toContain(TOKEN);
    const text = JSON.stringify(body);
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain('assignments');
    expect(text).not.toContain('email');
  });

  it('reports canAccept false for already joined or revealed participants (read-only resolve)', async () => {
    const memory = createMemoryInvitationStore('joined');
    const { handlers } = makeHandlers(memory.store);
    const joined = await handlers.resolve(makeRequest('resolve'));
    expect(joined.status).toBe(200);
    expect((await joined.json()).canAccept).toBe(false);

    memory.setStatus('opened_reveal');
    const reveal = await handlers.resolve(makeRequest('resolve'));
    expect(reveal.status).toBe(200);
    const revealBody = await reveal.json();
    expect(revealBody.participant.inviteStatus).toBe('opened_reveal');
    expect(revealBody.canAccept).toBe(false);
    expect(memory.acceptCalls).toHaveLength(0);
  });

  it('returns the same generic 404 for unknown or rotated tokens', async () => {
    const memory = createMemoryInvitationStore();
    memory.setFound(false);
    const { handlers } = makeHandlers(memory.store);

    const unknown = await handlers.resolve(makeRequest('resolve', { token: TOKEN }));
    const rotated = await handlers.resolve(makeRequest('resolve', { token: TOKEN_B }));

    for (const response of [unknown, rotated]) {
      expect(response.status).toBe(404);
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      expect(await response.json()).toEqual({
        error: {
          code: 'INVITATION_NOT_FOUND',
          message: 'This invitation link is invalid or has been replaced.',
        },
      });
    }
  });

  it('rejects malformed tokens, invalid JSON, oversized bodies, and cross-origin requests before store access', async () => {
    const memory = createMemoryInvitationStore();
    const { handlers } = makeHandlers(memory.store);

    const shortToken = await handlers.resolve(makeRequest('resolve', { token: 'short' }));
    expect(shortToken.status).toBe(400);
    expect((await shortToken.json()).error.code).toBe('VALIDATION_ERROR');
    expect(shortToken.headers.get('cache-control')).toBe('private, no-store');

    const extraField = await handlers.resolve(
      makeRequest('resolve', { body: { token: TOKEN, extra: true } }),
    );
    expect(extraField.status).toBe(400);
    expect((await extraField.json()).error.code).toBe('VALIDATION_ERROR');

    const malformed = await handlers.resolve(makeRequest('resolve', { rawBody: '{"token":' }));
    expect(malformed.status).toBe(400);
    expect((await malformed.json()).error.code).toBe('INVALID_JSON');

    const oversized = await handlers.resolve(
      makeRequest('resolve', { rawBody: JSON.stringify({ token: 'A'.repeat(3000) }) }),
    );
    expect(oversized.status).toBe(400);
    expect((await oversized.json()).error.fieldErrors._root).toBeDefined();
    expect(MAX_INVITATION_REQUEST_BYTES).toBe(2048);

    const crossOrigin = await handlers.resolve(
      makeRequest('resolve', { origin: 'https://attacker.example' }),
    );
    expect(crossOrigin.status).toBe(403);
    expect((await crossOrigin.json()).error.code).toBe('FORBIDDEN_ORIGIN');
    expect(crossOrigin.headers.get('cache-control')).toBe('private, no-store');

    const crossSite = await handlers.resolve(
      makeRequest('resolve', { origin: null, headers: { 'sec-fetch-site': 'cross-site' } }),
    );
    expect(crossSite.status).toBe(403);

    expect(memory.lookupHashes).toHaveLength(0);
  });

  it('returns a generic 500 without leaking store errors', async () => {
    const memory = createMemoryInvitationStore();
    memory.failNextLookup(new Error('database relation participants secret detail'));
    const { handlers } = makeHandlers(memory.store);

    const response = await handlers.resolve(makeRequest('resolve'));
    expect(response.status).toBe(500);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    const body = await response.json();
    expect(body).toEqual({
      error: { code: 'INTERNAL_ERROR', message: 'The request could not be completed.' },
    });
    expect(JSON.stringify(body)).not.toContain('secret detail');
  });

  it('rate limits resolve attempts by token hash with Retry-After and resets after the window', async () => {
    const memory = createMemoryInvitationStore();
    const rateLimitStore = createMemoryRateLimitStore();
    let current = new Date('2026-12-23T12:00:00.000Z');
    const { handlers } = makeHandlers(memory.store, {
      rateLimitStore: rateLimitStore.store,
      now: () => current,
    });

    for (let index = 0; index < INVITATION_RESOLVE_RATE_LIMIT; index += 1) {
      const response = await handlers.resolve(makeRequest('resolve'));
      expect(response.status).toBe(200);
    }
    const limited = await handlers.resolve(makeRequest('resolve'));
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toBe('60');
    expect(limited.headers.get('cache-control')).toBe('private, no-store');
    const limitedBody = await limited.json();
    expect(limitedBody.error.code).toBe('RATE_LIMITED');
    expect(limitedBody.retryAfterSeconds).toBe(60);

    // A different token has an independent bucket.
    expect((await handlers.resolve(makeRequest('resolve', { token: TOKEN_B }))).status).toBe(200);

    current = new Date('2026-12-23T12:01:01.000Z');
    expect((await handlers.resolve(makeRequest('resolve'))).status).toBe(200);
    expect(rateLimitStore.keys.every((key) => !key.includes(TOKEN))).toBe(true);
  });
});

describe('invitation accept endpoint', () => {
  it('accepts token-only without an account, is idempotent, and preserves opened_reveal', async () => {
    const memory = createMemoryInvitationStore('pending');
    const { handlers } = makeHandlers(memory.store);

    const first = await handlers.accept(makeRequest('accept'));
    expect(first.status).toBe(200);
    expect(first.headers.get('cache-control')).toBe('private, no-store');
    expect(await first.json()).toEqual({
      accepted: true,
      group: GROUP_SUMMARY,
      participant: { name: 'Sam', inviteStatus: 'joined' },
    });
    expect(memory.acceptCalls[0]).toEqual({
      tokenHash: hashInviteToken(TOKEN, SECRET),
      user: null,
    });

    const second = await handlers.accept(makeRequest('accept'));
    expect(second.status).toBe(200);
    expect((await second.json()).participant.inviteStatus).toBe('joined');

    memory.setStatus('opened_reveal');
    const reveal = await handlers.accept(makeRequest('accept'));
    expect(reveal.status).toBe(200);
    expect((await reveal.json()).participant.inviteStatus).toBe('opened_reveal');
  });

  it('forwards an authenticated user for optional matching-email linking', async () => {
    const memory = createMemoryInvitationStore('pending');
    const user = makeUser();
    const { handlers } = makeHandlers(memory.store, {
      authenticateOptional: async () => user,
    });

    const response = await handlers.accept(makeRequest('accept'));
    expect(response.status).toBe(200);
    expect(memory.acceptCalls[0]?.user).toEqual({ id: user.id, email: user.email });
  });

  it('treats authentication/read errors as token-only acceptance and never fails accept', async () => {
    const memory = createMemoryInvitationStore('pending');
    const { handlers } = makeHandlers(memory.store, {
      authenticateOptional: async () => {
        throw new URIError('malformed cookie');
      },
    });
    const response = await handlers.accept(makeRequest('accept'));
    expect(response.status).toBe(200);
    expect(memory.acceptCalls[0]?.user).toBeNull();
  });

  it('returns generic 404 for invalid tokens, rejects cross-origin, and sanitizes store failures', async () => {
    const memory = createMemoryInvitationStore();
    const { handlers } = makeHandlers(memory.store);

    const crossOrigin = await handlers.accept(
      makeRequest('accept', { origin: 'https://attacker.example' }),
    );
    expect(crossOrigin.status).toBe(403);
    expect(memory.acceptCalls).toHaveLength(0);

    memory.setFound(false);
    const notFound = await handlers.accept(makeRequest('accept'));
    expect(notFound.status).toBe(404);
    expect((await notFound.json()).error).toEqual({
      code: 'INVITATION_NOT_FOUND',
      message: 'This invitation link is invalid or has been replaced.',
    });

    memory.setFound(true);
    memory.failNextAccept(new Error('unique constraint secret detail'));
    const failed = await handlers.accept(makeRequest('accept'));
    expect(failed.status).toBe(500);
    const body = await failed.json();
    expect(body).toEqual({
      error: { code: 'INTERNAL_ERROR', message: 'The request could not be completed.' },
    });
    expect(JSON.stringify(body)).not.toContain('secret detail');
  });

  it('rate limits accept attempts separately from resolve', async () => {
    const memory = createMemoryInvitationStore();
    const { handlers } = makeHandlers(memory.store);

    for (let index = 0; index < INVITATION_ACCEPT_RATE_LIMIT; index += 1) {
      expect((await handlers.accept(makeRequest('accept'))).status).toBe(200);
    }
    const limited = await handlers.accept(makeRequest('accept'));
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toBe('900');
    expect((await limited.json()).retryAfterSeconds).toBe(900);
    expect(INVITATION_ACCEPT_RATE_LIMIT).toBeLessThan(INVITATION_RESOLVE_RATE_LIMIT);
  });
});

describe('invitation services', () => {
  it('raises InvitationServiceError for not-found lookups and accepts', async () => {
    const memory = createMemoryInvitationStore();
    memory.setFound(false);
    await expect(resolveInvitation(memory.store, 'hash')).rejects.toBeInstanceOf(
      InvitationServiceError,
    );
    await expect(acceptInvitation(memory.store, 'hash', null)).rejects.toMatchObject({
      code: 'INVITATION_NOT_FOUND',
    });
  });
});
