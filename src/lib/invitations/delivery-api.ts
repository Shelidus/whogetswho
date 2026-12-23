import { NextResponse } from 'next/server';
import { isSameOriginRequest } from '@/lib/auth/csrf';
import { consumeRateLimit, type RateLimitStore } from '@/lib/auth/rate-limit';
import type { SessionUser } from '@/lib/auth/session';
import type { GeneratedTokenPair } from '@/lib/auth/tokens';
import { readBoundedJsonBody } from '@/lib/http/read-bounded-json';
import type { MailProvider, MailProviderName } from '@/lib/mail/provider';
import {
  participantSendInviteSchema,
  uuidSchema,
  zodFieldErrors,
} from '@/lib/validation/schemas';
import { sendInvitationEmail } from './delivery-service';
import {
  InviteDeliveryServiceError,
  type InviteDeliveryApiErrorCode,
  type InviteDeliveryStore,
} from './delivery-types';

export const MAX_INVITE_SEND_REQUEST_BYTES = 1024;
export const INVITE_SEND_RATE_LIMIT = 30;
export const INVITE_SEND_RATE_WINDOW_SECONDS = 15 * 60;

export interface InviteDeliveryApiDependencies {
  store: InviteDeliveryStore;
  mailProvider: MailProvider;
  providerName: MailProviderName;
  appOrigin: string;
  inviteTokenSecret: string;
  rateLimitStore: RateLimitStore;
  authenticate: (request: Request) => Promise<SessionUser | null>;
  now?: () => Date;
  /** Optional test seam; production uses secure defaults. */
  createInviteToken?: (secret: string) => GeneratedTokenPair;
}

function jsonResponse(body: unknown, init: ResponseInit = {}) {
  const headers = new Headers(init.headers);
  headers.set('Cache-Control', 'private, no-store');
  return NextResponse.json(body, { ...init, headers });
}

function errorResponse(
  status: number,
  code: InviteDeliveryApiErrorCode,
  message: string,
  fieldErrors?: Record<string, string[]>,
  headers?: HeadersInit,
  extra: Record<string, unknown> = {},
) {
  return jsonResponse(
    {
      error: { code, message, ...(fieldErrors ? { fieldErrors } : {}) },
      ...extra,
    },
    { status, headers },
  );
}

function serviceErrorResponse(error: unknown) {
  if (error instanceof InviteDeliveryServiceError) {
    switch (error.code) {
      case 'GROUP_NOT_FOUND':
        return errorResponse(404, 'GROUP_NOT_FOUND', error.message);
      case 'GROUP_NOT_EDITABLE':
        return errorResponse(409, 'GROUP_NOT_EDITABLE', error.message);
      case 'PARTICIPANT_NOT_FOUND':
        return errorResponse(404, 'PARTICIPANT_NOT_FOUND', error.message);
      case 'PARTICIPANT_NO_EMAIL':
        return errorResponse(409, 'PARTICIPANT_NO_EMAIL', error.message);
      case 'INVITE_DELIVERY_FAILED':
        return errorResponse(503, 'INVITE_DELIVERY_FAILED', error.message, undefined, undefined, {
          linkReplaced: true,
        });
    }
  }
  // Provider errors, recipient addresses, tokens, and database details are
  // never returned or logged here.
  return errorResponse(500, 'INTERNAL_ERROR', 'The request could not be completed.');
}

export function createInviteDeliveryApiHandlers(deps: InviteDeliveryApiDependencies) {
  async function requireUser(request: Request): Promise<SessionUser | Response> {
    const user = await deps.authenticate(request);
    if (!user) return errorResponse(401, 'UNAUTHENTICATED', 'Sign in is required.');
    if (!isSameOriginRequest(request, deps.appOrigin)) {
      return errorResponse(403, 'FORBIDDEN_ORIGIN', 'Cross-origin request rejected.');
    }
    return user;
  }

  return {
    async send(request: Request, groupId: string, participantId: string) {
      try {
        const auth = await requireUser(request);
        if (auth instanceof Response) return auth;

        const parsedGroupId = uuidSchema.safeParse(groupId);
        if (!parsedGroupId.success) {
          return errorResponse(400, 'INVALID_GROUP_ID', 'Invalid group identifier.');
        }
        const parsedParticipantId = uuidSchema.safeParse(participantId);
        if (!parsedParticipantId.success) {
          return errorResponse(400, 'INVALID_PARTICIPANT_ID', 'Invalid participant identifier.');
        }

        const bodyResult = await readBoundedJsonBody(request, MAX_INVITE_SEND_REQUEST_BYTES);
        if (bodyResult.status === 'too_large') {
          return errorResponse(
            400,
            'VALIDATION_ERROR',
            'Please confirm the invitation request and try again.',
            { _root: ['Request body must be no larger than 1 KiB.'] },
          );
        }
        if (bodyResult.status === 'invalid') {
          return errorResponse(400, 'INVALID_JSON', 'Request body must be valid JSON.');
        }
        const parsed = participantSendInviteSchema.safeParse(bodyResult.value);
        if (!parsed.success) {
          return errorResponse(
            400,
            'VALIDATION_ERROR',
            'Please confirm the invitation request and try again.',
            zodFieldErrors(parsed.error),
          );
        }

        const now = deps.now ? deps.now() : new Date();
        const limited = await consumeRateLimit(
          {
            key: `invite:send:user:${auth.id}`,
            limit: INVITE_SEND_RATE_LIMIT,
            windowSeconds: INVITE_SEND_RATE_WINDOW_SECONDS,
          },
          deps.rateLimitStore,
          now,
        );
        if (!limited.allowed) {
          return errorResponse(
            429,
            'RATE_LIMITED',
            'Too many invitation emails. Please wait before sending more.',
            undefined,
            { 'Retry-After': String(limited.retryAfterSeconds) },
          );
        }

        const result = await sendInvitationEmail(
          deps.store,
          deps.mailProvider,
          deps.providerName,
          {
            groupId: parsedGroupId.data,
            organiserUserId: auth.id,
            participantId: parsedParticipantId.data,
          },
          {
            inviteTokenSecret: deps.inviteTokenSecret,
            appOrigin: deps.appOrigin,
            ...(deps.createInviteToken ? { createInviteToken: deps.createInviteToken } : {}),
          },
        );
        return jsonResponse({ sent: result.sent }, { status: 200 });
      } catch (error) {
        return serviceErrorResponse(error);
      }
    },
  };
}
