import { describe, expect, it } from 'vitest';
import type { RateLimitStore } from '@/lib/auth/rate-limit';
import { hashInviteToken } from '@/lib/auth/tokens';
import {
  createRevealApiHandlers,
  INVITATION_REVEAL_RATE_LIMIT,
  MAX_REVEAL_REQUEST_BYTES,
} from '@/lib/invitations/reveal-api';
import type { RevealOutcome, RevealStore } from '@/lib/invitations/reveal-types';
import { assignmentRevealResponseSchema } from '@/lib/validation/schemas';

const APP_ORIGIN = 'https://planner.example.test';
const SECRET = 'r'.repeat(64);
const TOKEN = 'R'.repeat(43);
const RECIPIENT_ID = '22222222-2222-4222-8222-222222222222';
const REVEAL_ISO = '2026-12-24T09:00:00.000Z';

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

function makeSuccessOutcome(): RevealOutcome {
  return {
    status: 'revealed',
    data: {
      revealedAt: REVEAL_ISO,
      recipient: {
        id: RECIPIENT_ID,
        name: 'Sam Recipient',
        wishlist: {
          participantId: RECIPIENT_ID,
          participantName: 'Sam Recipient',
          title: 'My wish list',
          updatedAt: REVEAL_ISO,
          items: [],
        },
      },
    },
  };
}

function makeRequest(body: unknown, origin = APP_ORIGIN) {
  return new Request(`${APP_ORIGIN}/api/invitation/reveal`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin,
      host: 'planner.example.test',
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

describe('POST /api/invitation/reveal API handler', () => {
  it('reveals only the permitted assignment payload and sets no-store headers', async () => {
    const rate = createMemoryRateLimitStore();
    const seenHashes: string[] = [];
    const store: RevealStore = {
      async revealAssignmentByTokenHash(tokenHash) {
        seenHashes.push(tokenHash);
        return makeSuccessOutcome();
      },
    };
    const handlers = createRevealApiHandlers({
      store,
      appOrigin: APP_ORIGIN,
      inviteTokenSecret: SECRET,
      rateLimitStore: rate.store,
    });

    const res = await handlers.reveal(makeRequest({ token: TOKEN }));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');

    const body = await res.json();
    expect(assignmentRevealResponseSchema.parse(body)).toEqual(body);
    expect(seenHashes).toEqual([hashInviteToken(TOKEN, SECRET)]);
    expect(rate.keys[0]).toBe(`invitation:reveal:token:${hashInviteToken(TOKEN, SECRET)}`);
    expect(JSON.stringify(body)).not.toContain(TOKEN);
    expect(JSON.stringify(body)).not.toContain('reservedByParticipantId');
  });

  it.each([
    ['not_found', 404, 'INVITATION_NOT_FOUND'],
    ['group_invalid_settings', 400, 'GROUP_INVALID_SETTINGS'],
    ['group_not_editable', 409, 'GROUP_NOT_EDITABLE'],
    ['group_not_drawn', 409, 'GROUP_NOT_DRAWN'],
    ['invitation_not_accepted', 409, 'INVITATION_NOT_ACCEPTED'],
    ['participant_not_in_draw', 409, 'PARTICIPANT_NOT_IN_DRAW'],
    ['assignment_not_found', 409, 'ASSIGNMENT_NOT_FOUND'],
  ] as const)(
    'maps store outcome %s -> HTTP %s (%s)',
    async (outcomeStatus, expectedHttp, expectedCode) => {
      const rate = createMemoryRateLimitStore();
      const store: RevealStore = {
        async revealAssignmentByTokenHash() {
          return { status: outcomeStatus };
        },
      };
      const handlers = createRevealApiHandlers({
        store,
        appOrigin: APP_ORIGIN,
        inviteTokenSecret: SECRET,
        rateLimitStore: rate.store,
      });

      const res = await handlers.reveal(makeRequest({ token: TOKEN }));
      expect(res.status).toBe(expectedHttp);
      expect(res.headers.get('cache-control')).toBe('private, no-store');
      const body = (await res.json()) as { error: { code: string } };
      expect(body.error.code).toBe(expectedCode);
    },
  );

  it('rejects cross-origin, malformed JSON, oversized body, unknown fields, and rate-limited requests', async () => {
    const rate = createMemoryRateLimitStore();
    const store: RevealStore = {
      async revealAssignmentByTokenHash() {
        return makeSuccessOutcome();
      },
    };
    const handlers = createRevealApiHandlers({
      store,
      appOrigin: APP_ORIGIN,
      inviteTokenSecret: SECRET,
      rateLimitStore: rate.store,
    });

    expect(
      (await handlers.reveal(makeRequest({ token: TOKEN }, 'https://evil.example'))).status,
    ).toBe(403);
    expect((await handlers.reveal(makeRequest('{bad json'))).status).toBe(400);
    expect(
      (
        await handlers.reveal(
          makeRequest({ token: TOKEN, padding: 'x'.repeat(MAX_REVEAL_REQUEST_BYTES + 10) }),
        )
      ).status,
    ).toBe(400);
    expect((await handlers.reveal(makeRequest({ token: TOKEN, extra: 1 }))).status).toBe(400);

    for (let i = 0; i < INVITATION_REVEAL_RATE_LIMIT; i++) {
      expect((await handlers.reveal(makeRequest({ token: TOKEN }))).status).toBe(200);
    }
    const limited = await handlers.reveal(makeRequest({ token: TOKEN }));
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toBeTruthy();
  });

  it('returns generic 500 without leaking internal details when store throws', async () => {
    const rate = createMemoryRateLimitStore();
    const store: RevealStore = {
      async revealAssignmentByTokenHash() {
        throw new Error('SECRET_DB_DETAIL_DO_NOT_LEAK');
      },
    };
    const handlers = createRevealApiHandlers({
      store,
      appOrigin: APP_ORIGIN,
      inviteTokenSecret: SECRET,
      rateLimitStore: rate.store,
    });

    const res = await handlers.reveal(makeRequest({ token: TOKEN }));
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(text).not.toContain('SECRET_DB_DETAIL_DO_NOT_LEAK');
    expect(text).not.toContain(TOKEN);
  });
});
