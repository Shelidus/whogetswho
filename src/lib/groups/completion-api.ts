import { NextResponse } from 'next/server';
import { isSameOriginRequest } from '@/lib/auth/csrf';
import type { SessionUser } from '@/lib/auth/session';
import { buildFeasibilityFailureBody } from '@/lib/exclusions/service';
import { readBoundedJsonBody } from '@/lib/http/read-bounded-json';
import { groupCompletionSchema, zodFieldErrors } from '@/lib/validation/schemas';
import { completeGroup } from './completion-service';
import type { GroupCompletionStore } from './completion-types';
import type { GroupRecord } from './types';

export const MAX_GROUP_COMPLETION_REQUEST_BYTES = 1024 * 1024;

export interface GroupCompletionApiDependencies {
  store: GroupCompletionStore;
  appOrigin: string;
  inviteTokenSecret: string;
  authenticate: (request: Request) => Promise<SessionUser | null>;
  /** Optional test seams; production uses secure defaults. */
  generateParticipantId?: () => string;
  createInviteToken?: (secret: string) => { token: string; tokenHash: string };
}

function jsonResponse(body: unknown, init: ResponseInit = {}) {
  const headers = new Headers(init.headers);
  headers.set('Cache-Control', 'private, no-store');
  return NextResponse.json(body, { ...init, headers });
}

function errorResponse(
  status: number,
  code: string,
  message: string,
  fieldErrors?: Record<string, string[]>,
) {
  return jsonResponse(
    { error: { code, message, ...(fieldErrors ? { fieldErrors } : {}) } },
    { status },
  );
}

function safeGroup(group: GroupRecord) {
  return {
    id: group.id,
    type: group.type,
    status: group.status,
    title: group.title,
    occasion: group.occasion,
    eventDate: group.eventDate,
    budgetMinor: group.budgetMinor,
    currency: group.currency,
    description: group.message,
    excludeMode: group.excludeMode,
    drawnAt: group.drawnAt?.toISOString() ?? null,
    createdAt: group.createdAt.toISOString(),
    updatedAt: group.updatedAt.toISOString(),
  };
}

export function createGroupCompletionApiHandlers(deps: GroupCompletionApiDependencies) {
  return {
    async complete(request: Request) {
      try {
        const auth = await deps.authenticate(request);
        if (!auth) return errorResponse(401, 'UNAUTHENTICATED', 'Sign in is required.');
        if (!isSameOriginRequest(request, deps.appOrigin)) {
          return errorResponse(403, 'FORBIDDEN_ORIGIN', 'Cross-origin request rejected.');
        }

        const bodyResult = await readBoundedJsonBody(request, MAX_GROUP_COMPLETION_REQUEST_BYTES);
        if (bodyResult.status === 'too_large') {
          return errorResponse(
            400,
            'VALIDATION_ERROR',
            'Please correct the celebration details and try again.',
            { _root: ['Request body must be no larger than 1 MiB.'] },
          );
        }
        if (bodyResult.status === 'invalid') {
          return errorResponse(400, 'INVALID_JSON', 'Request body must be valid JSON.');
        }

        const parsed = groupCompletionSchema.safeParse(bodyResult.value);
        if (!parsed.success) {
          return errorResponse(
            400,
            'VALIDATION_ERROR',
            'Please correct the celebration details and try again.',
            zodFieldErrors(parsed.error),
          );
        }

        const outcome = await completeGroup(
          deps.store,
          { id: auth.id, email: auth.email },
          parsed.data,
          {
            inviteTokenSecret: deps.inviteTokenSecret,
            appOrigin: deps.appOrigin,
            ...(deps.generateParticipantId
              ? { generateParticipantId: deps.generateParticipantId }
              : {}),
            ...(deps.createInviteToken ? { createInviteToken: deps.createInviteToken } : {}),
          },
        );
        if (outcome.status === 'infeasible') {
          return jsonResponse(buildFeasibilityFailureBody(outcome.result), { status: 422 });
        }

        const participants = outcome.participants.map((participant) => ({
          id: participant.id,
          clientId: participant.clientId,
          name: participant.name,
          participatesInDraw: participant.participatesInDraw,
          isOrganiser: participant.isOrganiser,
          inviteStatus: participant.inviteStatus,
          createdAt: participant.createdAt.toISOString(),
          inviteUrl: participant.inviteUrl,
        }));

        return jsonResponse(
          {
            group: safeGroup(outcome.group),
            participants,
            participantCount: participants.length,
          },
          { status: 201 },
        );
      } catch {
        // Database details, emails, tokens, and assignment data are never returned.
        return errorResponse(500, 'INTERNAL_ERROR', 'The request could not be completed.');
      }
    },
  };
}
