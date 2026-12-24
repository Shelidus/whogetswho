import { NextResponse } from 'next/server';
import type { z } from 'zod';

import { isSameOriginRequest } from '@/lib/auth/csrf';
import { consumeRateLimit, type RateLimitStore } from '@/lib/auth/rate-limit';
import { hashInviteToken } from '@/lib/auth/tokens';
import { readBoundedJsonBody } from '@/lib/http/read-bounded-json';
import {
  invitationTokenBodySchema,
  wishlistItemCreateSchema,
  wishlistItemDeleteSchema,
  wishlistItemUpdateSchema,
  wishlistRecipientViewSchema,
  wishlistUpdateSchema,
  zodFieldErrors,
} from '@/lib/validation/schemas';
import {
  addWishlistItemByTokenHash,
  deleteWishlistItemByTokenHash,
  getOwnWishlistByTokenHash,
  getRecipientWishlistByTokenHash,
  listWishlistPeersByTokenHash,
  updateOwnWishlistTitleByTokenHash,
  updateWishlistItemByTokenHash,
} from '@/lib/wishlists/service';
import {
  WishlistServiceError,
  type WishlistServiceErrorCode,
  type WishlistStore,
} from '@/lib/wishlists/types';

export const MAX_WISHLIST_REQUEST_BYTES = 8 * 1024;
export const WISHLIST_RATE_LIMIT = 60;
export const WISHLIST_RATE_WINDOW_SECONDS = 15 * 60;

export type WishlistApiErrorCode =
  | 'FORBIDDEN_ORIGIN'
  | 'PAYLOAD_TOO_LARGE'
  | 'INVALID_JSON'
  | 'VALIDATION_ERROR'
  | 'RATE_LIMITED'
  | 'INTERNAL_ERROR'
  | WishlistServiceErrorCode;

export interface WishlistApiDependencies {
  store: WishlistStore;
  appOrigin: string;
  inviteTokenSecret: string;
  rateLimitStore: RateLimitStore;
  now?: () => Date;
}

function jsonResponse(body: unknown, init: ResponseInit = {}) {
  const headers = new Headers(init.headers);
  headers.set('Cache-Control', 'private, no-store');
  return NextResponse.json(body, { ...init, headers });
}

function errorResponse(
  status: number,
  code: WishlistApiErrorCode,
  message: string,
  extra?: { fieldErrors?: Record<string, string[]>; retryAfterSeconds?: number },
) {
  const headers = new Headers();
  if (extra?.retryAfterSeconds !== undefined) {
    headers.set('Retry-After', String(extra.retryAfterSeconds));
  }

  return jsonResponse(
    {
      error: {
        code,
        message,
        ...(extra?.fieldErrors ? { fieldErrors: extra.fieldErrors } : {}),
      },
    },
    { status, headers },
  );
}

async function withWishlistTokenRequest<TSchema extends z.ZodType<{ token: string }>>(
  request: Request,
  deps: WishlistApiDependencies,
  schema: TSchema,
  rateLimitScope: string,
  handler: (input: {
    data: z.infer<TSchema>;
    tokenHash: string;
    now: Date;
  }) => Promise<NextResponse>,
): Promise<NextResponse> {
  if (!isSameOriginRequest(request, deps.appOrigin)) {
    return errorResponse(403, 'FORBIDDEN_ORIGIN', 'Cross-origin requests are not allowed.');
  }

  const bodyResult = await readBoundedJsonBody(request, MAX_WISHLIST_REQUEST_BYTES);
  if (bodyResult.status === 'too_large') {
    return errorResponse(413, 'PAYLOAD_TOO_LARGE', 'Request payload is too large.');
  }
  if (bodyResult.status === 'invalid') {
    return errorResponse(400, 'INVALID_JSON', 'Request body must be valid JSON.');
  }

  const parsed = schema.safeParse(bodyResult.value);
  if (!parsed.success) {
    return errorResponse(400, 'VALIDATION_ERROR', 'Invalid wish list request.', {
      fieldErrors: zodFieldErrors(parsed.error),
    });
  }

  const now = deps.now ? deps.now() : new Date();
  const tokenHash = hashInviteToken(parsed.data.token, deps.inviteTokenSecret);

  const rateLimit = await consumeRateLimit(
    {
      key: `invitation:wishlist:${rateLimitScope}:${tokenHash}`,
      windowSeconds: WISHLIST_RATE_WINDOW_SECONDS,
      limit: WISHLIST_RATE_LIMIT,
    },
    deps.rateLimitStore,
    now,
  );

  if (!rateLimit.allowed) {
    return errorResponse(
      429,
      'RATE_LIMITED',
      'Too many wish list requests. Please wait a moment and try again.',
      { retryAfterSeconds: rateLimit.retryAfterSeconds },
    );
  }

  try {
    return await handler({ data: parsed.data, tokenHash, now });
  } catch (error) {
    if (error instanceof WishlistServiceError) {
      return errorResponse(error.httpStatus, error.code, error.message);
    }

    console.error(
      '[wishlist-api] Unexpected error:',
      error instanceof Error ? error.name : 'Error',
    );
    return errorResponse(500, 'INTERNAL_ERROR', 'Unable to process your wish list request.');
  }
}

export function createWishlistApiHandlers(deps: WishlistApiDependencies) {
  return {
    async getOwnWishlist(request: Request) {
      return withWishlistTokenRequest(
        request,
        deps,
        invitationTokenBodySchema,
        'own-get',
        async ({ tokenHash, now }) => {
          const result = await getOwnWishlistByTokenHash(deps.store, { tokenHash, now });
          return jsonResponse(result, { status: 200 });
        },
      );
    },

    async updateOwnWishlist(request: Request) {
      return withWishlistTokenRequest(
        request,
        deps,
        wishlistUpdateSchema,
        'own-update',
        async ({ data, tokenHash, now }) => {
          const result = await updateOwnWishlistTitleByTokenHash(deps.store, {
            tokenHash,
            title: data.title,
            now,
          });
          return jsonResponse(result, { status: 200 });
        },
      );
    },

    async addWishlistItem(request: Request) {
      return withWishlistTokenRequest(
        request,
        deps,
        wishlistItemCreateSchema,
        'item-add',
        async ({ data, tokenHash, now }) => {
          const result = await addWishlistItemByTokenHash(deps.store, {
            tokenHash,
            title: data.title,
            url: data.url,
            priceMinor: data.priceMinor,
            notes: data.notes,
            now,
          });
          return jsonResponse(result, { status: 201 });
        },
      );
    },

    async updateWishlistItem(request: Request) {
      return withWishlistTokenRequest(
        request,
        deps,
        wishlistItemUpdateSchema,
        'item-update',
        async ({ data, tokenHash, now }) => {
          const result = await updateWishlistItemByTokenHash(deps.store, {
            tokenHash,
            itemId: data.itemId,
            title: data.title,
            url: data.url,
            priceMinor: data.priceMinor,
            notes: data.notes,
            now,
          });
          return jsonResponse(result, { status: 200 });
        },
      );
    },

    async deleteWishlistItem(request: Request) {
      return withWishlistTokenRequest(
        request,
        deps,
        wishlistItemDeleteSchema,
        'item-delete',
        async ({ data, tokenHash, now }) => {
          const result = await deleteWishlistItemByTokenHash(deps.store, {
            tokenHash,
            itemId: data.itemId,
            now,
          });
          return jsonResponse(result, { status: 200 });
        },
      );
    },

    async getRecipientWishlist(request: Request) {
      return withWishlistTokenRequest(
        request,
        deps,
        wishlistRecipientViewSchema,
        'recipient-get',
        async ({ data, tokenHash, now }) => {
          const result = await getRecipientWishlistByTokenHash(deps.store, {
            tokenHash,
            recipientParticipantId: data.recipientParticipantId,
            now,
          });
          return jsonResponse(result, { status: 200 });
        },
      );
    },

    async listWishlistPeers(request: Request) {
      return withWishlistTokenRequest(
        request,
        deps,
        invitationTokenBodySchema,
        'peers-list',
        async ({ tokenHash, now }) => {
          const result = await listWishlistPeersByTokenHash(deps.store, {
            tokenHash,
            now,
          });
          return jsonResponse(result, { status: 200 });
        },
      );
    },
  };
}
