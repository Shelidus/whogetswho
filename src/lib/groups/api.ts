import { NextResponse } from 'next/server';
import { isSameOriginRequest } from '@/lib/auth/csrf';
import type { SessionUser } from '@/lib/auth/session';
import { readBoundedJsonBody } from '@/lib/http/read-bounded-json';
import {
  archiveGroup,
  createGroup,
  getGroupDetails,
  listGroups,
  updateGroup,
} from '@/lib/groups/service';
import { GroupServiceError, type GroupRecord, type GroupStore } from '@/lib/groups/types';
import {
  managedGroupCreateSchema,
  managedGroupUpdateSchema,
  uuidSchema,
  zodFieldErrors,
} from '@/lib/validation/schemas';

export const MAX_GROUP_REQUEST_BYTES = 16 * 1024;

export interface GroupApiDependencies {
  store: GroupStore;
  appOrigin: string;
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

function serviceErrorResponse(error: unknown) {
  if (error instanceof GroupServiceError && error.code === 'GROUP_NOT_FOUND') {
    return errorResponse(404, error.code, error.message);
  }
  if (error instanceof GroupServiceError && error.code === 'GROUP_NOT_EDITABLE') {
    return errorResponse(409, error.code, error.message);
  }
  if (error instanceof GroupServiceError && error.code === 'GROUP_INVALID_SETTINGS') {
    return errorResponse(400, error.code, error.message);
  }
  // Database/provider details are intentionally not returned to callers.
  return errorResponse(500, 'INTERNAL_ERROR', 'The request could not be completed.');
}

export function createGroupApiHandlers(deps: GroupApiDependencies) {
  async function requireUser(request: Request, mutation: boolean): Promise<SessionUser | Response> {
    const user = await deps.authenticate(request);
    if (!user) return errorResponse(401, 'UNAUTHENTICATED', 'Sign in is required.');
    if (mutation && !isSameOriginRequest(request, deps.appOrigin)) {
      return errorResponse(403, 'FORBIDDEN_ORIGIN', 'Cross-origin request rejected.');
    }
    return user;
  }

  return {
    async create(request: Request) {
      try {
        const auth = await requireUser(request, true);
        if (auth instanceof Response) return auth;

        const bodyResult = await readBoundedJsonBody(request, MAX_GROUP_REQUEST_BYTES);
        if (bodyResult.status === 'too_large') {
          return errorResponse(413, 'PAYLOAD_TOO_LARGE', 'Request payload is too large.');
        }
        if (bodyResult.status === 'invalid') {
          return errorResponse(400, 'INVALID_JSON', 'Request body must be valid JSON.');
        }
        const parsed = managedGroupCreateSchema.safeParse(bodyResult.value);
        if (!parsed.success) {
          return errorResponse(
            400,
            'VALIDATION_ERROR',
            'Please correct the group details and try again.',
            zodFieldErrors(parsed.error),
          );
        }

        const group = await createGroup(deps.store, auth.id, {
          type: parsed.data.type,
          title: parsed.data.title,
          occasion: parsed.data.occasion,
          eventDate: parsed.data.eventDate ?? null,
          budgetMinor: parsed.data.budgetMinor ?? null,
          currency: parsed.data.currency,
          message: parsed.data.description ?? null,
          excludeMode: parsed.data.excludeMode,
        });
        return jsonResponse({ group: safeGroup(group), participantCount: 0 }, { status: 201 });
      } catch (error) {
        return serviceErrorResponse(error);
      }
    },

    async list(request: Request) {
      try {
        const auth = await requireUser(request, false);
        if (auth instanceof Response) return auth;

        const url = new URL(request.url);
        const pageValue = url.searchParams.get('page') ?? '1';
        const limitValue = url.searchParams.get('limit') ?? '20';
        if (!/^\d+$/.test(pageValue) || !/^\d+$/.test(limitValue)) {
          return errorResponse(
            400,
            'VALIDATION_ERROR',
            'Page and limit must be positive integers.',
          );
        }
        const page = Number(pageValue);
        const limit = Number(limitValue);
        if (
          !Number.isSafeInteger(page) ||
          page < 1 ||
          !Number.isSafeInteger(limit) ||
          limit < 1 ||
          limit > 100 ||
          !Number.isSafeInteger((page - 1) * limit)
        ) {
          return errorResponse(
            400,
            'VALIDATION_ERROR',
            'Page must be positive and limit must be between 1 and 100.',
          );
        }

        const result = await listGroups(deps.store, auth.id, { page, limit });
        return jsonResponse(
          {
            groups: result.items.map((item) => ({
              ...safeGroup(item),
              participantCount: item.participantCount,
            })),
            pagination: {
              page: result.page,
              limit: result.limit,
              total: result.total,
              totalPages: Math.ceil(result.total / result.limit),
            },
          },
          { status: 200 },
        );
      } catch (error) {
        return serviceErrorResponse(error);
      }
    },

    async get(request: Request, groupId: string) {
      try {
        const auth = await requireUser(request, false);
        if (auth instanceof Response) return auth;
        const parsedId = uuidSchema.safeParse(groupId);
        if (!parsedId.success)
          return errorResponse(400, 'INVALID_GROUP_ID', 'Invalid group identifier.');

        const details = await getGroupDetails(deps.store, parsedId.data, auth.id);
        const participants = details.participants.map((participant) => ({
          id: participant.id,
          name: participant.name,
          participatesInDraw: participant.participatesInDraw,
          isOrganiser: participant.isOrganiser,
          inviteStatus: participant.inviteStatus,
          createdAt: participant.createdAt.toISOString(),
        }));
        return jsonResponse(
          {
            group: safeGroup(details.group),
            participants,
            participantCount: participants.length,
          },
          { status: 200 },
        );
      } catch (error) {
        return serviceErrorResponse(error);
      }
    },

    async update(request: Request, groupId: string) {
      try {
        const auth = await requireUser(request, true);
        if (auth instanceof Response) return auth;
        const parsedId = uuidSchema.safeParse(groupId);
        if (!parsedId.success)
          return errorResponse(400, 'INVALID_GROUP_ID', 'Invalid group identifier.');

        const bodyResult = await readBoundedJsonBody(request, MAX_GROUP_REQUEST_BYTES);
        if (bodyResult.status === 'too_large') {
          return errorResponse(413, 'PAYLOAD_TOO_LARGE', 'Request payload is too large.');
        }
        if (bodyResult.status === 'invalid') {
          return errorResponse(400, 'INVALID_JSON', 'Request body must be valid JSON.');
        }
        const parsed = managedGroupUpdateSchema.safeParse(bodyResult.value);
        if (!parsed.success) {
          return errorResponse(
            400,
            'VALIDATION_ERROR',
            'Please correct the group details and try again.',
            zodFieldErrors(parsed.error),
          );
        }
        const { description, ...data } = parsed.data;
        const updated = await updateGroup(deps.store, parsedId.data, auth.id, {
          ...data,
          ...(description !== undefined ? { message: description } : {}),
        });
        return jsonResponse({ group: safeGroup(updated) }, { status: 200 });
      } catch (error) {
        return serviceErrorResponse(error);
      }
    },

    async archive(request: Request, groupId: string) {
      try {
        const auth = await requireUser(request, true);
        if (auth instanceof Response) return auth;
        const parsedId = uuidSchema.safeParse(groupId);
        if (!parsedId.success)
          return errorResponse(400, 'INVALID_GROUP_ID', 'Invalid group identifier.');
        const result = await archiveGroup(deps.store, parsedId.data, auth.id);
        return jsonResponse(result, { status: 200 });
      } catch (error) {
        return serviceErrorResponse(error);
      }
    },
  };
}
