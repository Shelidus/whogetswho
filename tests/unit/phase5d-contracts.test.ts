import { describe, expect, it } from 'vitest';
import {
  assignmentRevealResponseSchema,
  assignmentRevealSchema,
  giftReservationCreateSchema,
  giftReservationDeleteSchema,
  giverWishlistItemProjectionSchema,
  MAX_BUDGET_MINOR,
  ownerWishlistItemProjectionSchema,
  wishlistItemCreateSchema,
  wishlistItemDeleteSchema,
  wishlistItemInputSchema,
  wishlistItemUpdateSchema,
  wishlistRecipientViewSchema,
  wishlistTitleSchema,
  wishlistUpdateSchema,
} from '@/lib/validation/schemas';

const VALID_TOKEN = 'a'.repeat(43);
const VALID_UUID = '11111111-1111-4111-8111-111111111111';
const VALID_UUID_2 = '22222222-2222-4222-8222-222222222222';
const VALID_ISO = '2026-12-24T09:00:00.000Z';

describe('Phase 5D.1 request contracts & validation', () => {
  it('validates assignment reveal request strictly with capability token only', () => {
    expect(assignmentRevealSchema.parse({ token: VALID_TOKEN })).toEqual({ token: VALID_TOKEN });
    expect(assignmentRevealSchema.safeParse({ token: 'short' }).success).toBe(false);
    expect(assignmentRevealSchema.safeParse({ token: VALID_TOKEN, extra: true }).success).toBe(
      false,
    );
  });

  it('validates wishlist title and update requests', () => {
    expect(wishlistTitleSchema.parse('  My List  ')).toBe('My List');
    expect(wishlistTitleSchema.safeParse('   ').success).toBe(false);
    expect(wishlistTitleSchema.safeParse('x'.repeat(81)).success).toBe(false);

    expect(wishlistUpdateSchema.parse({ token: VALID_TOKEN, title: 'Holiday List' })).toEqual({
      token: VALID_TOKEN,
      title: 'Holiday List',
    });
    expect(
      wishlistUpdateSchema.safeParse({ token: VALID_TOKEN, title: 'Holiday List', id: VALID_UUID })
        .success,
    ).toBe(false);
  });

  it('validates wishlist item creation and reuses http/https URL and budget bounds', () => {
    const valid = wishlistItemCreateSchema.parse({
      token: VALID_TOKEN,
      title: '  Ceramic Mug  ',
      url: 'https://example.com/mug',
      priceMinor: 150000,
      notes: '  Blue glaze  ',
    });
    expect(valid).toEqual({
      token: VALID_TOKEN,
      title: 'Ceramic Mug',
      url: 'https://example.com/mug',
      priceMinor: 150000,
      notes: 'Blue glaze',
    });

    expect(
      wishlistItemInputSchema.safeParse({ title: 'Book', url: 'javascript:alert(1)' }).success,
    ).toBe(false);
    expect(wishlistItemInputSchema.safeParse({ title: 'Book', priceMinor: -1 }).success).toBe(
      false,
    );
    expect(
      wishlistItemInputSchema.safeParse({ title: 'Book', priceMinor: MAX_BUDGET_MINOR + 1 })
        .success,
    ).toBe(false);
    expect(
      wishlistItemCreateSchema.safeParse({
        token: VALID_TOKEN,
        title: 'Book',
        reservedByParticipantId: VALID_UUID,
      }).success,
    ).toBe(false);
  });

  it('validates wishlist item update and deletion strictly', () => {
    expect(
      wishlistItemUpdateSchema.safeParse({ token: VALID_TOKEN, itemId: VALID_UUID }).success,
    ).toBe(false);

    expect(
      wishlistItemUpdateSchema.parse({
        token: VALID_TOKEN,
        itemId: VALID_UUID,
        url: null,
        notes: null,
      }),
    ).toEqual({
      token: VALID_TOKEN,
      itemId: VALID_UUID,
      url: null,
      notes: null,
    });

    expect(wishlistItemDeleteSchema.parse({ token: VALID_TOKEN, itemId: VALID_UUID })).toEqual({
      token: VALID_TOKEN,
      itemId: VALID_UUID,
    });
    expect(
      wishlistItemDeleteSchema.safeParse({ token: VALID_TOKEN, itemId: 'not-a-uuid' }).success,
    ).toBe(false);
  });

  it('validates recipient wishlist view and reservation create/delete requests', () => {
    expect(wishlistRecipientViewSchema.parse({ token: VALID_TOKEN })).toEqual({
      token: VALID_TOKEN,
    });
    expect(
      wishlistRecipientViewSchema.parse({
        token: VALID_TOKEN,
        recipientParticipantId: VALID_UUID,
      }),
    ).toEqual({
      token: VALID_TOKEN,
      recipientParticipantId: VALID_UUID,
    });

    expect(giftReservationCreateSchema.parse({ token: VALID_TOKEN, itemId: VALID_UUID })).toEqual({
      token: VALID_TOKEN,
      itemId: VALID_UUID,
    });
    expect(giftReservationDeleteSchema.parse({ token: VALID_TOKEN, itemId: VALID_UUID })).toEqual({
      token: VALID_TOKEN,
      itemId: VALID_UUID,
    });
    expect(
      giftReservationCreateSchema.safeParse({
        token: VALID_TOKEN,
        itemId: VALID_UUID,
        reservedByParticipantId: VALID_UUID_2,
      }).success,
    ).toBe(false);
  });
});

describe('Phase 5D.1 privacy projection schemas', () => {
  const baseItem = {
    id: VALID_UUID,
    title: 'Coffee Grinder',
    url: 'https://example.com/grinder',
    priceMinor: 200000,
    notes: 'Burr grinder',
    sortOrder: 0,
    createdAt: VALID_ISO,
  };

  it('rejects any reservation fields on owner-facing wishlist item projections', () => {
    expect(ownerWishlistItemProjectionSchema.safeParse(baseItem).success).toBe(true);
    expect(
      ownerWishlistItemProjectionSchema.safeParse({ ...baseItem, isReserved: true }).success,
    ).toBe(false);
    expect(
      ownerWishlistItemProjectionSchema.safeParse({ ...baseItem, reservedByMe: false }).success,
    ).toBe(false);
    expect(
      ownerWishlistItemProjectionSchema.safeParse({
        ...baseItem,
        reservedByParticipantId: VALID_UUID_2,
      }).success,
    ).toBe(false);
  });

  it('allows only boolean reservation flags on giver-facing projections and rejects reservedByParticipantId', () => {
    const giverItem = { ...baseItem, isReserved: true, reservedByMe: false };
    expect(giverWishlistItemProjectionSchema.safeParse(giverItem).success).toBe(true);
    expect(
      giverWishlistItemProjectionSchema.safeParse({
        ...giverItem,
        reservedByParticipantId: VALID_UUID_2,
      }).success,
    ).toBe(false);

    const revealPayload = {
      revealedAt: VALID_ISO,
      recipient: {
        id: VALID_UUID_2,
        name: 'Sam',
        wishlist: {
          participantId: VALID_UUID_2,
          participantName: 'Sam',
          title: 'My wish list',
          updatedAt: VALID_ISO,
          items: [giverItem],
        },
      },
    };
    expect(assignmentRevealResponseSchema.safeParse(revealPayload).success).toBe(true);
    expect(
      assignmentRevealResponseSchema.safeParse({
        ...revealPayload,
        recipient: { ...revealPayload.recipient, email: 'sam@example.com' },
      }).success,
    ).toBe(false);
  });
});
