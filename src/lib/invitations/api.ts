import { NextResponse } from 'next/server';
import { isSameOriginRequest } from '@/lib/auth/csrf';
import { consumeRateLimit, type RateLimitStore } from '@/lib/auth/rate-limit';
import type { SessionUser } from '@/lib/auth/session';
import { hashInviteToken } from '@/lib/auth/tokens';
import { readBoundedJsonBody } from '@/lib/http/read-bounded-json';
import { invitationTokenBodySchema, zodFieldErrors } from '@/lib/validation/schemas';
import { acceptInvitation, resolveInvitation } from './service';
import {
  InvitationServiceError,
  type InvitationApiErrorCode,
  type InvitationStore,
} from './types';

export const MAX_INVITATION_REQUEST_BYTES = 2048;
export const INVITATION_RESOLVE_RATE_LIMIT = 60;
export const INVITATION_RESOLVE_WINDOW_SECONDS = 60;
export const INVITATION_ACCEPT_RATE_LIMIT = 30;
export const INVITATION_ACCEPT_WINDOW_SECONDS = 15 * 60;

export interface InvitationApiDependencies {
  store: InvitationStore;
  appOrigin: string;
  inviteTokenSecret: string;
  rateLimitStore: RateLimitStore;
  authenticateOptional: (request: Request) => Promise<SessionUser | null>;
  now?: () => Date;
}

function jsonResponse(body: unknown, init: ResponseInit = {}) {
  const headers = new Headers(init.headers);
  headers.set('Cache-Control', 'private, no-store');
  return NextResponse.json(body, { ...init, headers });
}

function errorResponse(
  status: number,
  code: InvitationApiErrorCode,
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

function serviceErrorResponse(error: unknown) {
  if (error instanceof InvitationServiceError) {
    return errorResponse(404, 'INVITATION_NOT_FOUND', error.message);
  }
  // Database details, raw tokens, emails, and assignment data are never returned.
  return errorResponse(500, 'INTERNAL_ERROR', 'The request could not be completed.');
}

async function readTokenBody(
  request: Request,
): Promise<{ ok: true; token: string } | { ok: false; response: Response }> {
  const bodyResult = await readBoundedJsonBody(request, MAX_INVITATION_REQUEST_BYTES);
  if (bodyResult.status === 'too_large') {
    return {
      ok: false,
      response: errorResponse(
        400,
        'VALIDATION_ERROR',
        'Enter a valid invitation link.',
        { _root: ['Request body must be no larger than 2 KiB.'] },
      ),
    };
  }
  if (bodyResult.status === 'invalid') {
    return {
      ok: false,
      response: errorResponse(400, 'INVALID_JSON', 'Request body must be valid JSON.'),
    };
  }
  const parsed = invitationTokenBodySchema.safeParse(bodyResult.value);
  if (!parsed.success) {
    return {
      ok: false,
      response: errorResponse(
        400,
        'VALIDATION_ERROR',
        'Enter a valid invitation link.',
        zodFieldErrors(parsed.error),
      ),
    };
  }
  return { ok: true, token: parsed.data.token };
}

export function createInvitationApiHandlers(deps: InvitationApiDependencies) {
  async function enforceRateLimit(
    action: 'resolve' | 'accept',
    tokenHash: string,
  ): Promise<Response | null> {
    const limit =
      action === 'resolve' ? INVITATION_RESOLVE_RATE_LIMIT : INVITATION_ACCEPT_RATE_LIMIT;
    const windowSeconds =
      action === 'resolve'
        ? INVITATION_RESOLVE_WINDOW_SECONDS
        : INVITATION_ACCEPT_WINDOW_SECONDS;
    const now = deps.now ? deps.now() : new Date();
    // Key by the HMAC hash, never by the raw token.
    const result = await consumeRateLimit(
      {
        key: `invitation:${action}:token:${tokenHash}`,
        limit,
        windowSeconds,
      },
      deps.rateLimitStore,
      now,
    );
    if (result.allowed) return null;
    return jsonResponse(
      {
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many invitation attempts. Please wait and try again.',
        },
        retryAfterSeconds: result.retryAfterSeconds,
      },
      { status: 429, headers: { 'Retry-After': String(result.retryAfterSeconds) } },
    );
  }

  async function prepareToken(
    request: Request,
    action: 'resolve' | 'accept',
  ): Promise<
    | { ok: true; tokenHash: string }
    | { ok: false; response: Response }
  > {
    if (!isSameOriginRequest(request, deps.appOrigin)) {
      return {
        ok: false,
        response: errorResponse(403, 'FORBIDDEN_ORIGIN', 'Cross-origin request rejected.'),
      };
    }

    const body = await readTokenBody(request);
    if (!body.ok) return body;

    assertInviteSecret(deps.inviteTokenSecret);
    const tokenHash = hashInviteToken(body.token, deps.inviteTokenSecret);
    const limited = await enforceRateLimit(action, tokenHash);
    if (limited) return { ok: false, response: limited };
    return { ok: true, tokenHash };
  }

  return {
    async resolve(request: Request) {
      try {
        const prepared = await prepareToken(request, 'resolve');
        if (!prepared.ok) return prepared.response;

        const result = await resolveInvitation(deps.store, prepared.tokenHash);
        return jsonResponse(
          {
            group: result.group,
            participant: result.participant,
            canAccept: result.participant.inviteStatus === 'pending',
          },
          { status: 200 },
        );
      } catch (error) {
        return serviceErrorResponse(error);
      }
    },

    async accept(request: Request) {
      try {
        const prepared = await prepareToken(request, 'accept');
        if (!prepared.ok) return prepared.response;

        let user: SessionUser | null = null;
        try {
          user = await deps.authenticateOptional(request);
        } catch {
          // An unreadable/malformed session cookie must not block token-only
          // acceptance or expose an authentication error.
          user = null;
        }

        const result = await acceptInvitation(
          deps.store,
          prepared.tokenHash,
          user ? { id: user.id, email: user.email } : null,
        );
        return jsonResponse(
          {
            accepted: true,
            group: result.group,
            participant: result.participant,
          },
          { status: 200 },
        );
      } catch (error) {
        return serviceErrorResponse(error);
      }
    },
  };
}
