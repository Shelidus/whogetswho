import { NextResponse } from 'next/server';
import type { z } from 'zod';

import { isSameOriginRequest } from '@/lib/auth/csrf';
import { consumeRateLimit, type RateLimitStore } from '@/lib/auth/rate-limit';
import { hashInviteToken } from '@/lib/auth/tokens';
import { readBoundedJsonBody } from '@/lib/http/read-bounded-json';
import {
  cancelWishlistReservationByTokenHash,
  reserveWishlistItemByTokenHash,
} from '@/lib/reservations/service';
import {
  ReservationServiceError,
  type ReservationServiceErrorCode,
  type ReservationStore,
} from '@/lib/reservations/types';
import {
  giftReservationCreateSchema,
  giftReservationDeleteSchema,
  zodFieldErrors,
} from '@/lib/validation/schemas';

export const MAX_RESERVATION_REQUEST_BYTES = 2048;
export const RESERVATION_RATE_LIMIT = 60;
export const RESERVATION_RATE_WINDOW_SECONDS = 15 * 60;

export type ReservationApiErrorCode =
  | 'FORBIDDEN_ORIGIN'
  | 'PAYLOAD_TOO_LARGE'
  | 'INVALID_JSON'
  | 'VALIDATION_ERROR'
  | 'RATE_LIMITED'
  | 'INTERNAL_ERROR'
  | ReservationServiceErrorCode;

export interface ReservationApiDependencies {
  store: ReservationStore;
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
  code: ReservationApiErrorCode,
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

async function withReservationTokenRequest<
  TSchema extends z.ZodType<{ token: string; itemId: string }>,
>(
  request: Request,
  deps: ReservationApiDependencies,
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

  const bodyResult = await readBoundedJsonBody(request, MAX_RESERVATION_REQUEST_BYTES);
  if (bodyResult.status === 'too_large') {
    return errorResponse(413, 'PAYLOAD_TOO_LARGE', 'Request payload is too large.');
  }
  if (bodyResult.status === 'invalid') {
    return errorResponse(400, 'INVALID_JSON', 'Request body must be valid JSON.');
  }

  const parsed = schema.safeParse(bodyResult.value);
  if (!parsed.success) {
    return errorResponse(400, 'VALIDATION_ERROR', 'Invalid gift reservation request.', {
      fieldErrors: zodFieldErrors(parsed.error),
    });
  }

  const now = deps.now ? deps.now() : new Date();
  const tokenHash = hashInviteToken(parsed.data.token, deps.inviteTokenSecret);

  const rateLimit = await consumeRateLimit(
    {
      key: `invitation:reservation:${rateLimitScope}:${tokenHash}`,
      windowSeconds: RESERVATION_RATE_WINDOW_SECONDS,
      limit: RESERVATION_RATE_LIMIT,
    },
    deps.rateLimitStore,
    now,
  );

  if (!rateLimit.allowed) {
    return errorResponse(
      429,
      'RATE_LIMITED',
      'Too many gift reservation requests. Please wait a moment and try again.',
      { retryAfterSeconds: rateLimit.retryAfterSeconds },
    );
  }

  try {
    return await handler({ data: parsed.data, tokenHash, now });
  } catch (error) {
    if (error instanceof ReservationServiceError) {
      return errorResponse(error.httpStatus, error.code, error.message);
    }

    console.error(
      '[reservation-api] Unexpected error:',
      error instanceof Error ? error.name : 'Error',
    );
    return errorResponse(500, 'INTERNAL_ERROR', 'Unable to process your gift reservation request.');
  }
}

export function createReservationApiHandlers(deps: ReservationApiDependencies) {
  return {
    async createReservation(request: Request) {
      return withReservationTokenRequest(
        request,
        deps,
        giftReservationCreateSchema,
        'create',
        async ({ data, tokenHash, now }) => {
          const result = await reserveWishlistItemByTokenHash(deps.store, {
            tokenHash,
            itemId: data.itemId,
            now,
          });
          return jsonResponse(result, { status: 201 });
        },
      );
    },

    async deleteReservation(request: Request) {
      return withReservationTokenRequest(
        request,
        deps,
        giftReservationDeleteSchema,
        'delete',
        async ({ data, tokenHash, now }) => {
          const result = await cancelWishlistReservationByTokenHash(deps.store, {
            tokenHash,
            itemId: data.itemId,
            now,
          });
          return jsonResponse(result, { status: 200 });
        },
      );
    },
  };
}
