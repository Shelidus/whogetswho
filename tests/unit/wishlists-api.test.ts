import { describe, expect, it } from 'vitest';
import type { RateLimitStore } from '@/lib/auth/rate-limit';
import { hashInviteToken } from '@/lib/auth/tokens';
import {
  giverWishlistProjectionSchema,
  ownerWishlistProjectionSchema,
} from '@/lib/validation/schemas';
import {
  createWishlistApiHandlers,
  MAX_WISHLIST_REQUEST_BYTES,
  WISHLIST_RATE_LIMIT,
} from '@/lib/wishlists/api';
import type { WishlistStore } from '@/lib/wishlists/types';

const APP_ORIGIN = 'https://planner.example.test';
const SECRET = 'w'.repeat(64);
const TOKEN = 'W'.repeat(43);
const RECIPIENT_ID = '22222222-2222-4222-8222-222222222222';
const WISHLIST_ID = '33333333-3333-4333-8333-333333333333';
const ITEM_ID = '44444444-4444-4444-8444-444444444444';
const NOW_ISO = '2026-12-24T10:00:00.000Z';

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

function makeOwnerWishlist() {
  return {
    id: WISHLIST_ID,
    title: 'Holiday Picks',
    updatedAt: NOW_ISO,
    items: [
      {
        id: ITEM_ID,
        title: 'Ceramic Mug',
        url: 'https://example.com/mug',
        priceMinor: 75000,
        notes: 'Matte green if possible',
        sortOrder: 0,
        createdAt: NOW_ISO,
      },
    ],
  };
}

function makeGiverWishlist() {
  return {
    participantId: RECIPIENT_ID,
    participantName: 'Diya',
    title: 'Diya List',
    updatedAt: NOW_ISO,
    items: [
      {
        id: ITEM_ID,
        title: 'Board Game',
        url: 'https://example.com/game',
        priceMinor: 150000,
        notes: '2-4 players',
        sortOrder: 0,
        createdAt: NOW_ISO,
        isReserved: false,
        reservedByMe: false,
      },
    ],
  };
}

function createStubWishlistStore(overrides?: Partial<WishlistStore>): WishlistStore {
  return {
    async getOwnWishlist() {
      return { status: 'ok', wishlist: makeOwnerWishlist() };
    },
    async updateOwnWishlistTitle() {
      return { status: 'ok', wishlist: makeOwnerWishlist() };
    },
    async addWishlistItem() {
      const wishlist = makeOwnerWishlist();
      return { status: 'ok', wishlist, item: wishlist.items[0]! };
    },
    async updateWishlistItem() {
      const wishlist = makeOwnerWishlist();
      return { status: 'ok', wishlist, item: wishlist.items[0]! };
    },
    async deleteWishlistItem() {
      return { status: 'ok', wishlist: { ...makeOwnerWishlist(), items: [] } };
    },
    async getRecipientWishlist() {
      return { status: 'ok', wishlist: makeGiverWishlist() };
    },
    async listWishlistPeers() {
      return { status: 'ok', peers: [{ id: RECIPIENT_ID, name: 'Diya' }] };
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

describe('Wishlist API handlers (Phase 5D.3)', () => {
  it('returns own wishlist projection with private no-store header and hashes token', async () => {
    const rateLimit = createMemoryRateLimitStore();
    let seenHash = '';
    const handlers = createWishlistApiHandlers({
      store: createStubWishlistStore({
        async getOwnWishlist({ tokenHash }) {
          seenHash = tokenHash;
          return { status: 'ok', wishlist: makeOwnerWishlist() };
        },
      }),
      appOrigin: APP_ORIGIN,
      inviteTokenSecret: SECRET,
      rateLimitStore: rateLimit.store,
      now: () => new Date(NOW_ISO),
    });

    const response = await handlers.getOwnWishlist(
      makeRequest('/api/invitation/wishlist/get', { token: TOKEN }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');

    const json = (await response.json()) as { wishlist: unknown };
    const parsed = ownerWishlistProjectionSchema.parse(json.wishlist);
    expect(parsed.items).toHaveLength(1);
    expect(seenHash).toBe(hashInviteToken(TOKEN, SECRET));
    expect(rateLimit.keys[0]).toContain(seenHash);
    expect(JSON.stringify(json)).not.toContain(TOKEN);
    expect(JSON.stringify(json)).not.toContain('reservedByParticipantId');
    expect(JSON.stringify(json)).not.toContain('isReserved');
  });

  it('rejects cross-origin requests, oversized payloads, and invalid JSON', async () => {
    const handlers = createWishlistApiHandlers({
      store: createStubWishlistStore(),
      appOrigin: APP_ORIGIN,
      inviteTokenSecret: SECRET,
      rateLimitStore: createMemoryRateLimitStore().store,
    });

    const crossOrigin = await handlers.getOwnWishlist(
      makeRequest('/api/invitation/wishlist/get', { token: TOKEN }, 'https://evil.example.test'),
    );
    expect(crossOrigin.status).toBe(403);

    const tooLarge = await handlers.addWishlistItem(
      makeRequest('/api/invitation/wishlist/items/add', {
        token: TOKEN,
        title: 'x'.repeat(MAX_WISHLIST_REQUEST_BYTES + 100),
      }),
    );
    expect(tooLarge.status).toBe(413);

    const badJson = await handlers.getOwnWishlist(
      makeRequest('/api/invitation/wishlist/get', '{not-json'),
    );
    expect(badJson.status).toBe(400);
  });

  it('rejects invalid URLs, negative prices, overlong notes, and unknown fields', async () => {
    const handlers = createWishlistApiHandlers({
      store: createStubWishlistStore(),
      appOrigin: APP_ORIGIN,
      inviteTokenSecret: SECRET,
      rateLimitStore: createMemoryRateLimitStore().store,
    });

    const badUrl = await handlers.addWishlistItem(
      makeRequest('/api/invitation/wishlist/items/add', {
        token: TOKEN,
        title: 'Book',
        url: 'javascript:alert(1)',
      }),
    );
    expect(badUrl.status).toBe(400);

    const badPrice = await handlers.addWishlistItem(
      makeRequest('/api/invitation/wishlist/items/add', {
        token: TOKEN,
        title: 'Book',
        priceMinor: -10,
      }),
    );
    expect(badPrice.status).toBe(400);

    const badNotes = await handlers.addWishlistItem(
      makeRequest('/api/invitation/wishlist/items/add', {
        token: TOKEN,
        title: 'Book',
        notes: 'n'.repeat(501),
      }),
    );
    expect(badNotes.status).toBe(400);

    const unknownField = await handlers.updateOwnWishlist(
      makeRequest('/api/invitation/wishlist/update', {
        token: TOKEN,
        title: 'Valid',
        extraField: 'nope',
      }),
    );
    expect(unknownField.status).toBe(400);
  });

  it('maps store errors to expected HTTP statuses', async () => {
    const handlers = createWishlistApiHandlers({
      store: createStubWishlistStore({
        async updateOwnWishlistTitle() {
          return { status: 'group_not_editable' };
        },
        async addWishlistItem() {
          return { status: 'item_limit_reached' };
        },
        async updateWishlistItem() {
          return { status: 'item_not_found' };
        },
        async getRecipientWishlist() {
          return { status: 'forbidden_recipient' };
        },
        async listWishlistPeers() {
          return { status: 'unsupported_group_mode' };
        },
      }),
      appOrigin: APP_ORIGIN,
      inviteTokenSecret: SECRET,
      rateLimitStore: createMemoryRateLimitStore().store,
    });

    expect(
      (
        await handlers.updateOwnWishlist(
          makeRequest('/api/invitation/wishlist/update', { token: TOKEN, title: 'New' }),
        )
      ).status,
    ).toBe(409);

    expect(
      (
        await handlers.addWishlistItem(
          makeRequest('/api/invitation/wishlist/items/add', { token: TOKEN, title: 'Item' }),
        )
      ).status,
    ).toBe(409);

    expect(
      (
        await handlers.updateWishlistItem(
          makeRequest('/api/invitation/wishlist/items/update', {
            token: TOKEN,
            itemId: ITEM_ID,
            title: 'Updated',
          }),
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await handlers.getRecipientWishlist(
          makeRequest('/api/invitation/wishlist/recipient', {
            token: TOKEN,
            recipientParticipantId: RECIPIENT_ID,
          }),
        )
      ).status,
    ).toBe(403);

    expect(
      (
        await handlers.listWishlistPeers(
          makeRequest('/api/invitation/wishlist/peers', { token: TOKEN }),
        )
      ).status,
    ).toBe(409);
  });

  it('validates recipient wishlist projection and peer listing', async () => {
    const handlers = createWishlistApiHandlers({
      store: createStubWishlistStore(),
      appOrigin: APP_ORIGIN,
      inviteTokenSecret: SECRET,
      rateLimitStore: createMemoryRateLimitStore().store,
    });

    const recipientRes = await handlers.getRecipientWishlist(
      makeRequest('/api/invitation/wishlist/recipient', { token: TOKEN }),
    );
    expect(recipientRes.status).toBe(200);
    const recipientJson = (await recipientRes.json()) as { wishlist: unknown };
    const parsed = giverWishlistProjectionSchema.parse(recipientJson.wishlist);
    expect(parsed.participantId).toBe(RECIPIENT_ID);
    expect(JSON.stringify(recipientJson)).not.toContain('reservedByParticipantId');

    const peersRes = await handlers.listWishlistPeers(
      makeRequest('/api/invitation/wishlist/peers', { token: TOKEN }),
    );
    expect(peersRes.status).toBe(200);
    const peersJson = (await peersRes.json()) as { peers: Array<{ id: string; name: string }> };
    expect(peersJson.peers).toEqual([{ id: RECIPIENT_ID, name: 'Diya' }]);
  });

  it('enforces per-token rate limiting', async () => {
    const handlers = createWishlistApiHandlers({
      store: createStubWishlistStore(),
      appOrigin: APP_ORIGIN,
      inviteTokenSecret: SECRET,
      rateLimitStore: createMemoryRateLimitStore().store,
      now: () => new Date(NOW_ISO),
    });

    for (let idx = 0; idx < WISHLIST_RATE_LIMIT; idx += 1) {
      const ok = await handlers.getOwnWishlist(
        makeRequest('/api/invitation/wishlist/get', { token: TOKEN }),
      );
      expect(ok.status).toBe(200);
    }

    const limited = await handlers.getOwnWishlist(
      makeRequest('/api/invitation/wishlist/get', { token: TOKEN }),
    );
    expect(limited.status).toBe(429);
    expect(limited.headers.get('Retry-After')).toBeTruthy();
  });
});
