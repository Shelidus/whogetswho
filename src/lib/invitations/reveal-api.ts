import { NextResponse } from 'next/server';
import { isSameOriginRequest } from '@/lib/auth/csrf';
import { consumeRateLimit, type RateLimitStore } from '@/lib/auth/rate-limit';
import { hashInviteToken } from '@/lib/auth/tokens';
import { readBoundedJsonBody } from '@/lib/http/read-bounded-json';
import { assignmentRevealSchema, zodFieldErrors } from '@/lib/validation/schemas';
import { revealInvitationAssignment } from './reveal-service';
import {
  RevealServiceError,
  type RevealApiErrorCode,
  type RevealServiceErrorCode,
  type RevealStore,
} from './reveal-types';

export const MAX_REVEAL_REQUEST_BYTES = 2048;
export const INVITATION_REVEAL_RATE_LIMIT = 30;
export const INVITATION_REVEAL_WINDOW_SECONDS = 15 * 60;

export interface RevealApiDependencies {
  store: RevealStore;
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
  code: RevealApiErrorCode,
  message: string,
  fieldErrors?: Record<string, string[]>,
  headers?: HeadersInit,
) {
  return jsonResponse(
    { error: { code, message, ...(fieldErrors ? { fieldErrors } : {}) } },
    { status, headers },
  );
}

function assertInviteSecret(secret: string): void {
  if (typeof secret !== 'string' || secret.length < 32) {
    throw new Error('Invite token secret is not configured.');
  }
}

const SERVICE_ERROR_STATUS: Record<RevealServiceErrorCode, number> = {
  INVITATION_NOT_FOUND: 404,
  GROUP_INVALID_SETTINGS: 400,
  GROUP_NOT_EDITABLE: 409,
  GROUP_NOT_DRAWN: 409,
  INVITATION_NOT_ACCEPTED: 409,
  PARTICIPANT_NOT_IN_DRAW: 409,
  ASSIGNMENT_NOT_FOUND: 409,
};

function serviceErrorResponse(error: unknown) {
  if (error instanceof RevealServiceError) {
    return errorResponse(SERVICE_ERROR_STATUS[error.code], error.code, error.message);
  }
  // Never expose database details, raw tokens, emails, or assignment data.
  return errorResponse(500, 'INTERNAL_ERROR', 'The request could not be completed.');
}

export function createRevealApiHandlers(deps: RevealApiDependencies) {
  return {
    async reveal(request: Request) {
      try {
        if (!isSameOriginRequest(request, deps.appOrigin)) {
          return errorResponse(403, 'FORBIDDEN_ORIGIN', 'Cross-origin request rejected.');
        }

        const bodyResult = await readBoundedJsonBody(request, MAX_REVEAL_REQUEST_BYTES);
        if (bodyResult.status === 'too_large') {
          return errorResponse(400, 'VALIDATION_ERROR', 'Enter a valid invitation link.', {
            _root: ['Request body must be no larger than 2 KiB.'],
          });
        }
        if (bodyResult.status === 'invalid') {
          return errorResponse(400, 'INVALID_JSON', 'Request body must be valid JSON.');
        }

        const parsed = assignmentRevealSchema.safeParse(bodyResult.value);
        if (!parsed.success) {
          return errorResponse(
            400,
            'VALIDATION_ERROR',
            'Enter a valid invitation link.',
            zodFieldErrors(parsed.error),
          );
        }

        assertInviteSecret(deps.inviteTokenSecret);
        const tokenHash = hashInviteToken(parsed.data.token, deps.inviteTokenSecret);
        const now = deps.now ? deps.now() : new Date();
        const rateLimit = await consumeRateLimit(
          {
            key: `invitation:reveal:token:${tokenHash}`,
            limit: INVITATION_REVEAL_RATE_LIMIT,
            windowSeconds: INVITATION_REVEAL_WINDOW_SECONDS,
          },
          deps.rateLimitStore,
          now,
        );
        if (!rateLimit.allowed) {
          return jsonResponse(
            {
              error: {
                code: 'RATE_LIMITED',
                message: 'Too many reveal attempts. Please wait and try again.',
              },
              retryAfterSeconds: rateLimit.retryAfterSeconds,
            },
            { status: 429, headers: { 'Retry-After': String(rateLimit.retryAfterSeconds) } },
          );
        }

        const data = await revealInvitationAssignment(deps.store, tokenHash);
        return jsonResponse(data, { status: 200 });
      } catch (error) {
        return serviceErrorResponse(error);
      }
    },
  };
}
