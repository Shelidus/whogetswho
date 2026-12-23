import { NextResponse } from 'next/server';
import { isSameOriginRequest } from '@/lib/auth/csrf';
import type { SessionUser } from '@/lib/auth/session';
import { buildFeasibilityFailureBody } from '@/lib/exclusions/service';
import { readBoundedJsonBody } from '@/lib/http/read-bounded-json';
import {
  groupDrawSchema,
  groupRedrawSchema,
  uuidSchema,
  zodFieldErrors,
} from '@/lib/validation/schemas';
import { drawGroup, redrawGroup } from './draw-service';
import { DrawServiceError, type GroupDrawStore } from './draw-types';

export const MAX_GROUP_DRAW_REQUEST_BYTES = 1024;

export interface GroupDrawApiDependencies {
  store: GroupDrawStore;
  appOrigin: string;
  authenticate: (request: Request) => Promise<SessionUser | null>;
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

function serviceErrorResponse(error: unknown) {
  if (error instanceof DrawServiceError) {
    switch (error.code) {
      case 'GROUP_NOT_FOUND':
        return errorResponse(404, error.code, error.message);
      case 'GROUP_INVALID_SETTINGS':
        return errorResponse(400, error.code, error.message);
      case 'GROUP_ALREADY_DRAWN':
      case 'GROUP_NOT_DRAWN':
      case 'GROUP_NOT_EDITABLE':
        return errorResponse(409, error.code, error.message);
      case 'DRAW_INFEASIBLE':
        if (error.feasibility) {
          return jsonResponse(buildFeasibilityFailureBody(error.feasibility), { status: 422 });
        }
        break;
    }
  }
  // Database/matching details and assignment mappings are never returned.
  return errorResponse(500, 'INTERNAL_ERROR', 'The request could not be completed.');
}

export function createGroupDrawApiHandlers(deps: GroupDrawApiDependencies) {
  async function requireUser(request: Request): Promise<SessionUser | Response> {
    const user = await deps.authenticate(request);
    if (!user) return errorResponse(401, 'UNAUTHENTICATED', 'Sign in is required.');
    if (!isSameOriginRequest(request, deps.appOrigin)) {
      return errorResponse(403, 'FORBIDDEN_ORIGIN', 'Cross-origin request rejected.');
    }
    return user;
  }

  return {
    async draw(request: Request, groupId: string) {
      try {
        const auth = await requireUser(request);
        if (auth instanceof Response) return auth;

        const parsedGroupId = uuidSchema.safeParse(groupId);
        if (!parsedGroupId.success) {
          return errorResponse(400, 'INVALID_GROUP_ID', 'Invalid group identifier.');
        }

        const bodyResult = await readBoundedJsonBody(request, MAX_GROUP_DRAW_REQUEST_BYTES);
        if (bodyResult.status === 'too_large') {
          return errorResponse(
            400,
            'VALIDATION_ERROR',
            'Please correct the draw request and try again.',
            { _root: ['Request body must be no larger than 1 KiB.'] },
          );
        }
        if (bodyResult.status === 'invalid') {
          return errorResponse(400, 'INVALID_JSON', 'Request body must be valid JSON.');
        }

        const parsed = groupDrawSchema.safeParse(bodyResult.value);
        if (!parsed.success) {
          return errorResponse(
            400,
            'VALIDATION_ERROR',
            'Please correct the draw request and try again.',
            zodFieldErrors(parsed.error),
          );
        }

        const result = await drawGroup(deps.store, parsedGroupId.data, auth.id);
        return jsonResponse(
          {
            status: result.status,
            drawnAt: result.drawnAt.toISOString(),
            count: result.count,
          },
          { status: 200 },
        );
      } catch (error) {
        return serviceErrorResponse(error);
      }
    },

    async redraw(request: Request, groupId: string) {
      try {
        const auth = await requireUser(request);
        if (auth instanceof Response) return auth;

        const parsedGroupId = uuidSchema.safeParse(groupId);
        if (!parsedGroupId.success) {
          return errorResponse(400, 'INVALID_GROUP_ID', 'Invalid group identifier.');
        }

        const bodyResult = await readBoundedJsonBody(request, MAX_GROUP_DRAW_REQUEST_BYTES);
        if (bodyResult.status === 'too_large') {
          return errorResponse(
            400,
            'VALIDATION_ERROR',
            'Please confirm the redraw request and try again.',
            { _root: ['Request body must be no larger than 1 KiB.'] },
          );
        }
        if (bodyResult.status === 'invalid') {
          return errorResponse(400, 'INVALID_JSON', 'Request body must be valid JSON.');
        }

        const parsed = groupRedrawSchema.safeParse(bodyResult.value);
        if (!parsed.success) {
          return errorResponse(
            400,
            'VALIDATION_ERROR',
            'Please confirm the redraw request and try again.',
            zodFieldErrors(parsed.error),
          );
        }

        const result = await redrawGroup(deps.store, parsedGroupId.data, auth.id);
        return jsonResponse(
          {
            status: result.status,
            drawRound: result.drawRound,
          },
          { status: 200 },
        );
      } catch (error) {
        return serviceErrorResponse(error);
      }
    },
  };
}
