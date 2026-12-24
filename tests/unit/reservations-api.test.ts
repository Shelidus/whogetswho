import { describe, expect, it } from 'vitest';
import type { RateLimitStore } from '@/lib/auth/rate-limit';
import { hashInviteToken } from '@/lib/auth/tokens';
import {
  createReservationApiHandlers,
  MAX_RESERVATION_REQUEST_BYTES,
  RESERVATION_RATE_LIMIT,
} from '@/lib/reservations/api';
import type { ReservationStore } from '@/lib/reservations/types';

const APP_ORIGIN = 'https://planner.example.test';
const SECRET = 'g'.repeat(64);
const TOKEN = 'G'.repeat(43);
const ITEM_ID = '44444444-4444-4444-8444-444444444444';
const NOW_ISO = '2026-12-24T10:30:00.000Z';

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

function createStubReservationStore(overrides?: Partial<ReservationStore>): ReservationStore {
  return {
    async reserveItem({ itemId }) {
      return {
        status: 'reserved',
        reservation: { itemId, isReserved: true, reservedByMe: true },
      };
    },
    async cancelReservation({ itemId }) {
      return {
        status: 'cancelled',
        reservation: { itemId, isReserved: false, reservedByMe: false },
      };
    },
    ...overrides,
  };
}

function makeRequest(path: string, body: unknown, origin = APP_ORIGIN) {
  return new Request(`${APP_ORIGIN}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: origin,
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

describe('Gift Reservation API handlers (Phase 5D.4)', () => {
  it('reserves and cancels an item with private no-store header and hashed token', async () => {
    const rateLimit = createMemoryRateLimitStore();
    let seenHash = '';
    const handlers = createReservationApiHandlers({
      store: createStubReservationStore({
        async reserveItem({ tokenHash, itemId }) {
          seenHash = tokenHash;
          return {
            status: 'reserved',
            reservation: { itemId, isReserved: true, reservedByMe: true },
          };
        },
      }),
      appOrigin: APP_ORIGIN,
      inviteTokenSecret: SECRET,
      rateLimitStore: rateLimit.store,
      now: () => new Date(NOW_ISO),
    });

    const createRes = await handlers.createReservation(
      makeRequest('/api/invitation/reservations/create', { token: TOKEN, itemId: ITEM_ID }),
    );
    expect(createRes.status).toBe(201);
    expect(createRes.headers.get('Cache-Control')).toBe('private, no-store');
    const createJson = (await createRes.json()) as Record<string, unknown>;
    expect(createJson).toEqual({ itemId: ITEM_ID, isReserved: true, reservedByMe: true });
    expect(seenHash).toBe(hashInviteToken(TOKEN, SECRET));
    expect(JSON.stringify(createJson)).not.toContain('reservedByParticipantId');
    expect(JSON.stringify(createJson)).not.toContain(TOKEN);

    const deleteRes = await handlers.deleteReservation(
      makeRequest('/api/invitation/reservations/delete', { token: TOKEN, itemId: ITEM_ID }),
    );
    expect(deleteRes.status).toBe(200);
    expect(deleteRes.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await deleteRes.json()).toEqual({
      itemId: ITEM_ID,
      isReserved: false,
      reservedByMe: false,
    });
  });

  it('rejects cross-origin requests, oversized payloads, invalid JSON, and unknown fields', async () => {
    const handlers = createReservationApiHandlers({
      store: createStubReservationStore(),
      appOrigin: APP_ORIGIN,
      inviteTokenSecret: SECRET,
      rateLimitStore: createMemoryRateLimitStore().store,
    });

    expect(
      (
        await handlers.createReservation(
          makeRequest(
            '/api/invitation/reservations/create',
            { token: TOKEN, itemId: ITEM_ID },
            'https://evil.example.test',
          ),
        )
      ).status,
    ).toBe(403);

    expect(
      (
        await handlers.createReservation(
          makeRequest('/api/invitation/reservations/create', {
            token: TOKEN,
            itemId: ITEM_ID,
            extra: 'x'.repeat(MAX_RESERVATION_REQUEST_BYTES + 100),
          }),
        )
      ).status,
    ).toBe(413);

    expect(
      (
        await handlers.createReservation(
          makeRequest('/api/invitation/reservations/create', '{bad-json'),
        )
      ).status,
    ).toBe(400);

    expect(
      (
        await handlers.deleteReservation(
          makeRequest('/api/invitation/reservations/delete', {
            token: TOKEN,
            itemId: ITEM_ID,
            extraField: true,
          }),
        )
      ).status,
    ).toBe(400);
  });

  it('maps all reservation error statuses cleanly without exposing actor identity', async () => {
    const statuses: Array<
      [Awaited<ReturnType<ReservationStore['reserveItem']>>['status'], number]
    > = [
      ['invalid_token', 404],
      ['group_not_editable', 409],
      ['invitation_not_accepted', 409],
      ['item_not_found', 404],
      ['cannot_reserve_own_wishlist', 403],
      ['group_not_drawn', 409],
      ['participant_not_in_draw', 403],
      ['assignment_not_revealed', 409],
      ['forbidden_recipient', 403],
      ['already_reserved', 409],
    ];

    for (const [status, expectedHttp] of statuses) {
      const handlers = createReservationApiHandlers({
        store: createStubReservationStore({
          async reserveItem() {
            return { status } as Awaited<ReturnType<ReservationStore['reserveItem']>>;
          },
        }),
        appOrigin: APP_ORIGIN,
        inviteTokenSecret: SECRET,
        rateLimitStore: createMemoryRateLimitStore().store,
      });

      const res = await handlers.createReservation(
        makeRequest('/api/invitation/reservations/create', { token: TOKEN, itemId: ITEM_ID }),
      );
      expect(res.status).toBe(expectedHttp);
      const bodyText = await res.text();
      expect(bodyText).not.toContain('reservedByParticipantId');
    }

    const cancelHandlers = createReservationApiHandlers({
      store: createStubReservationStore({
        async cancelReservation() {
          return { status: 'reservation_not_found' };
        },
      }),
      appOrigin: APP_ORIGIN,
      inviteTokenSecret: SECRET,
      rateLimitStore: createMemoryRateLimitStore().store,
    });
    const cancelRes = await cancelHandlers.deleteReservation(
      makeRequest('/api/invitation/reservations/delete', { token: TOKEN, itemId: ITEM_ID }),
    );
    expect(cancelRes.status).toBe(404);
  });

  it('enforces per-token rate limiting', async () => {
    const handlers = createReservationApiHandlers({
      store: createStubReservationStore(),
      appOrigin: APP_ORIGIN,
      inviteTokenSecret: SECRET,
      rateLimitStore: createMemoryRateLimitStore().store,
      now: () => new Date(NOW_ISO),
    });

    for (let idx = 0; idx < RESERVATION_RATE_LIMIT; idx += 1) {
      const ok = await handlers.createReservation(
        makeRequest('/api/invitation/reservations/create', { token: TOKEN, itemId: ITEM_ID }),
      );
      expect(ok.status).toBe(201);
    }

    const limited = await handlers.createReservation(
      makeRequest('/api/invitation/reservations/create', { token: TOKEN, itemId: ITEM_ID }),
    );
    expect(limited.status).toBe(429);
    expect(limited.headers.get('Retry-After')).toBeTruthy();
  });
});
