import { NextResponse } from 'next/server';
import { isSameOriginRequest } from '@/lib/auth/csrf';
import type { SessionUser } from '@/lib/auth/session';
import { readBoundedJsonBody } from '@/lib/http/read-bounded-json';
import {
  participantCreateSchema,
  participantUpdateSchema,
  uuidSchema,
  zodFieldErrors,
} from '@/lib/validation/schemas';
import {
  addParticipant,
  listParticipants,
  removeParticipant,
  rotateParticipantToken,
  updateParticipant,
} from './service';
import {
  ParticipantServiceError,
  type ParticipantRecord,
  type ParticipantServiceErrorCode,
  type ParticipantStore,
} from './types';

export const MAX_PARTICIPANT_REQUEST_BYTES = 16 * 1024;

export interface ParticipantApiDependencies {
  store: ParticipantStore;
  appOrigin: string;
  inviteTokenSecret: string;
  authenticate: (request: Request) => Promise<SessionUser | null>;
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

function jsonResponse(body: unknown, init: ResponseInit = {}) {
  const headers = new Headers(init.headers);
  headers.set('Cache-Control', 'private, no-store');
  return NextResponse.json(body, { ...init, headers });
}

function emptyResponse(status: number) {
  const headers = new Headers();
  headers.set('Cache-Control', 'private, no-store');
  return new Response(null, { status, headers });
}

function safeParticipant(participant: ParticipantRecord) {
  return {
    id: participant.id,
    name: participant.name,
    hasEmail: participant.hasEmail,
    participatesInDraw: participant.participatesInDraw,
    isOrganiser: participant.isOrganiser,
    inviteStatus: participant.inviteStatus,
    createdAt: participant.createdAt.toISOString(),
  };
}

const SERVICE_ERROR_STATUS: Record<ParticipantServiceErrorCode, number> = {
  GROUP_NOT_FOUND: 404,
  GROUP_NOT_EDITABLE: 409,
  PARTICIPANT_NOT_FOUND: 404,
  PARTICIPANT_ORGANISER_PROTECTED: 409,
  PARTICIPANT_HAS_ASSIGNMENTS: 409,
  VALIDATION_ERROR: 400,
};

function serviceErrorResponse(error: unknown) {
  if (error instanceof ParticipantServiceError) {
    return errorResponse(
      SERVICE_ERROR_STATUS[error.code],
      error.code,
      error.message,
      error.fieldErrors,
    );
  }
  // Database/provider details, token material, and email addresses are
  // intentionally never returned to callers or logged here.
  return errorResponse(500, 'INTERNAL_ERROR', 'The request could not be completed.');
}

export function createParticipantApiHandlers(deps: ParticipantApiDependencies) {
  async function requireUser(request: Request, mutation: boolean): Promise<SessionUser | Response> {
    const user = await deps.authenticate(request);
    if (!user) return errorResponse(401, 'UNAUTHENTICATED', 'Sign in is required.');
    if (mutation && !isSameOriginRequest(request, deps.appOrigin)) {
      return errorResponse(403, 'FORBIDDEN_ORIGIN', 'Cross-origin request rejected.');
    }
    return user;
  }

  return {
    async list(request: Request, groupId: string) {
      try {
        const auth = await requireUser(request, false);
        if (auth instanceof Response) return auth;
        const parsedGroupId = uuidSchema.safeParse(groupId);
        if (!parsedGroupId.success) {
          return errorResponse(400, 'INVALID_GROUP_ID', 'Invalid group identifier.');
        }

        const participants = await listParticipants(deps.store, parsedGroupId.data, auth.id);
        return jsonResponse(
          {
            participants: participants.map(safeParticipant),
            participantCount: participants.length,
          },
          { status: 200 },
        );
      } catch (error) {
        return serviceErrorResponse(error);
      }
    },

    async create(request: Request, groupId: string) {
      try {
        const auth = await requireUser(request, true);
        if (auth instanceof Response) return auth;
        const parsedGroupId = uuidSchema.safeParse(groupId);
        if (!parsedGroupId.success) {
          return errorResponse(400, 'INVALID_GROUP_ID', 'Invalid group identifier.');
        }

        const bodyResult = await readBoundedJsonBody(request, MAX_PARTICIPANT_REQUEST_BYTES);
        if (bodyResult.status === 'too_large') {
          return errorResponse(413, 'PAYLOAD_TOO_LARGE', 'Request payload is too large.');
        }
        if (bodyResult.status === 'invalid') {
          return errorResponse(400, 'INVALID_JSON', 'Request body must be valid JSON.');
        }
        const parsed = participantCreateSchema.safeParse(bodyResult.value);
        if (!parsed.success) {
          return errorResponse(
            400,
            'VALIDATION_ERROR',
            'Please correct the participant details and try again.',
            zodFieldErrors(parsed.error),
          );
        }

        const result = await addParticipant(deps.store, parsedGroupId.data, auth.id, parsed.data, {
          inviteTokenSecret: deps.inviteTokenSecret,
          appOrigin: deps.appOrigin,
        });
        return jsonResponse(
          { participant: safeParticipant(result.participant), inviteUrl: result.inviteUrl },
          { status: 201 },
        );
      } catch (error) {
        return serviceErrorResponse(error);
      }
    },

    async update(request: Request, groupId: string, participantId: string) {
      try {
        const auth = await requireUser(request, true);
        if (auth instanceof Response) return auth;
        const parsedGroupId = uuidSchema.safeParse(groupId);
        if (!parsedGroupId.success) {
          return errorResponse(400, 'INVALID_GROUP_ID', 'Invalid group identifier.');
        }
        const parsedParticipantId = uuidSchema.safeParse(participantId);
        if (!parsedParticipantId.success) {
          return errorResponse(400, 'INVALID_PARTICIPANT_ID', 'Invalid participant identifier.');
        }

        const bodyResult = await readBoundedJsonBody(request, MAX_PARTICIPANT_REQUEST_BYTES);
        if (bodyResult.status === 'too_large') {
          return errorResponse(413, 'PAYLOAD_TOO_LARGE', 'Request payload is too large.');
        }
        if (bodyResult.status === 'invalid') {
          return errorResponse(400, 'INVALID_JSON', 'Request body must be valid JSON.');
        }
        const parsed = participantUpdateSchema.safeParse(bodyResult.value);
        if (!parsed.success) {
          return errorResponse(
            400,
            'VALIDATION_ERROR',
            'Please correct the participant details and try again.',
            zodFieldErrors(parsed.error),
          );
        }

        const participant = await updateParticipant(
          deps.store,
          parsedGroupId.data,
          auth.id,
          parsedParticipantId.data,
          parsed.data,
        );
        return jsonResponse({ participant: safeParticipant(participant) }, { status: 200 });
      } catch (error) {
        return serviceErrorResponse(error);
      }
    },

    async remove(request: Request, groupId: string, participantId: string) {
      try {
        const auth = await requireUser(request, true);
        if (auth instanceof Response) return auth;
        const parsedGroupId = uuidSchema.safeParse(groupId);
        if (!parsedGroupId.success) {
          return errorResponse(400, 'INVALID_GROUP_ID', 'Invalid group identifier.');
        }
        const parsedParticipantId = uuidSchema.safeParse(participantId);
        if (!parsedParticipantId.success) {
          return errorResponse(400, 'INVALID_PARTICIPANT_ID', 'Invalid participant identifier.');
        }

        await removeParticipant(deps.store, parsedGroupId.data, auth.id, parsedParticipantId.data);
        return emptyResponse(204);
      } catch (error) {
        return serviceErrorResponse(error);
      }
    },

    async rotateToken(request: Request, groupId: string, participantId: string) {
      try {
        const auth = await requireUser(request, true);
        if (auth instanceof Response) return auth;
        const parsedGroupId = uuidSchema.safeParse(groupId);
        if (!parsedGroupId.success) {
          return errorResponse(400, 'INVALID_GROUP_ID', 'Invalid group identifier.');
        }
        const parsedParticipantId = uuidSchema.safeParse(participantId);
        if (!parsedParticipantId.success) {
          return errorResponse(400, 'INVALID_PARTICIPANT_ID', 'Invalid participant identifier.');
        }

        const result = await rotateParticipantToken(
          deps.store,
          parsedGroupId.data,
          auth.id,
          parsedParticipantId.data,
          {
            inviteTokenSecret: deps.inviteTokenSecret,
            appOrigin: deps.appOrigin,
          },
        );
        return jsonResponse({ inviteUrl: result.inviteUrl }, { status: 200 });
      } catch (error) {
        return serviceErrorResponse(error);
      }
    },
  };
}
