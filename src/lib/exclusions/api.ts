import { NextResponse } from 'next/server';
import { getClientIp, isSameOriginRequest } from '@/lib/auth/csrf';
import { consumeRateLimit, type RateLimitStore } from '@/lib/auth/rate-limit';
import type { SessionUser } from '@/lib/auth/session';
import {
  updateExclusionsSchema,
  uuidSchema,
  validateExclusionsSchema,
  zodFieldErrors,
} from '@/lib/validation/schemas';
import {
  buildFeasibilityFailureBody,
  checkExclusionFeasibility,
  replaceExclusions,
} from './service';
import {
  ExclusionServiceError,
  type ExclusionServiceErrorCode,
  type ExclusionStore,
} from './types';

export const EXCLUSION_VALIDATION_RATE_LIMIT = 60;
export const EXCLUSION_VALIDATION_RATE_WINDOW_SECONDS = 60;
export const MAX_EXCLUSION_REQUEST_BYTES = 1024 * 1024;

export interface ExclusionValidationRateLimitConfig {
  limit: number;
  windowSeconds: number;
}

export interface ExclusionApiDependencies {
  store: ExclusionStore;
  appOrigin: string;
  authenticate: (request: Request) => Promise<SessionUser | null>;
  rateLimitStore: RateLimitStore;
  trustedProxyHops?: number;
  validationRateLimit?: ExclusionValidationRateLimitConfig;
  now?: () => Date;
}

type JsonBodyReadResult =
  { status: 'ok'; value: unknown } | { status: 'too_large' } | { status: 'invalid' };

async function readJsonBody(request: Request, maxBytes: number): Promise<JsonBodyReadResult> {
  const contentLengthHeader = request.headers.get('content-length');
  if (contentLengthHeader !== null) {
    const trimmedContentLength = contentLengthHeader.trim();
    if (/^\d+$/.test(trimmedContentLength) && Number(trimmedContentLength) > maxBytes) {
      return { status: 'too_large' };
    }
  }

  const body = request.body;
  if (!body) {
    return { status: 'invalid' };
  }

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  let tooLarge = false;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        tooLarge = true;
        await reader.cancel().catch(() => undefined);
        break;
      }
      chunks.push(value);
    }
  } catch {
    await reader.cancel().catch(() => undefined);
    return { status: 'invalid' };
  } finally {
    reader.releaseLock();
  }

  if (tooLarge) return { status: 'too_large' };

  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  let raw: string;
  try {
    raw = new TextDecoder().decode(bytes);
  } catch {
    return { status: 'invalid' };
  }
  try {
    return { status: 'ok', value: JSON.parse(raw) as unknown };
  } catch {
    return { status: 'invalid' };
  }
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
  headers?: HeadersInit,
) {
  return jsonResponse(
    { error: { code, message, ...(fieldErrors ? { fieldErrors } : {}) } },
    { status, headers },
  );
}

/**
 * Group rule IDs are participant UUIDs. Normalize UUID text case before schema
 * validation so duplicate/self/overlap checks run on the same canonical form
 * that PostgreSQL and the persistence layer use.
 */
function normalizeGroupExclusionBody(body: unknown): unknown {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return body;
  const record = body as Record<string, unknown>;
  if (!Array.isArray(record.rules)) return body;
  return {
    ...record,
    rules: record.rules.map((rule) => {
      if (!rule || typeof rule !== 'object' || Array.isArray(rule)) return rule;
      const ruleRecord = rule as Record<string, unknown>;
      return {
        ...ruleRecord,
        ...(typeof ruleRecord.giverId === 'string'
          ? { giverId: ruleRecord.giverId.trim().toLowerCase() }
          : {}),
        ...(typeof ruleRecord.excludedId === 'string'
          ? { excludedId: ruleRecord.excludedId.trim().toLowerCase() }
          : {}),
      };
    }),
  };
}

const SERVICE_ERROR_STATUS: Record<
  Exclude<ExclusionServiceErrorCode, 'EXCLUSIONS_INFEASIBLE'>,
  number
> = {
  GROUP_NOT_FOUND: 404,
  GROUP_NOT_EDITABLE: 409,
  GROUP_INVALID_SETTINGS: 400,
  VALIDATION_ERROR: 400,
};

function serviceErrorResponse(error: unknown) {
  if (error instanceof ExclusionServiceError) {
    if (error.code === 'EXCLUSIONS_INFEASIBLE' && error.feasibility) {
      return jsonResponse(buildFeasibilityFailureBody(error.feasibility), { status: 422 });
    }
    if (error.code !== 'EXCLUSIONS_INFEASIBLE') {
      return errorResponse(
        SERVICE_ERROR_STATUS[error.code],
        error.code,
        error.message,
        error.fieldErrors,
      );
    }
  }
  // Database/provider details, participant identities, and assignment data are
  // intentionally never returned to callers or logged here.
  return errorResponse(500, 'INTERNAL_ERROR', 'The request could not be completed.');
}

export function createExclusionApiHandlers(deps: ExclusionApiDependencies) {
  async function requireUser(request: Request): Promise<SessionUser | Response> {
    const user = await deps.authenticate(request);
    if (!user) return errorResponse(401, 'UNAUTHENTICATED', 'Sign in is required.');
    if (!isSameOriginRequest(request, deps.appOrigin)) {
      return errorResponse(403, 'FORBIDDEN_ORIGIN', 'Cross-origin request rejected.');
    }
    return user;
  }

  return {
    async validate(request: Request) {
      try {
        if (!isSameOriginRequest(request, deps.appOrigin)) {
          return errorResponse(403, 'FORBIDDEN_ORIGIN', 'Cross-origin request rejected.');
        }

        const rateLimitConfig = deps.validationRateLimit ?? {
          limit: EXCLUSION_VALIDATION_RATE_LIMIT,
          windowSeconds: EXCLUSION_VALIDATION_RATE_WINDOW_SECONDS,
        };
        const clientIp = getClientIp(request, deps.trustedProxyHops ?? 0);
        const now = deps.now ? deps.now() : new Date();
        const rateLimit = await consumeRateLimit(
          {
            key: `exclusions:validate:ip:${clientIp}`,
            limit: rateLimitConfig.limit,
            windowSeconds: rateLimitConfig.windowSeconds,
          },
          deps.rateLimitStore,
          now,
        );
        if (!rateLimit.allowed) {
          return jsonResponse(
            {
              error: {
                code: 'RATE_LIMITED',
                message: 'Too many exclusion validation requests. Please try again later.',
              },
              retryAfterSeconds: rateLimit.retryAfterSeconds,
            },
            {
              status: 429,
              headers: { 'Retry-After': String(rateLimit.retryAfterSeconds) },
            },
          );
        }

        const bodyResult = await readJsonBody(request, MAX_EXCLUSION_REQUEST_BYTES);
        if (bodyResult.status === 'too_large') {
          return errorResponse(
            400,
            'VALIDATION_ERROR',
            'Please correct the exclusion details and try again.',
            { _root: ['Request body must be no larger than 1 MiB.'] },
          );
        }
        if (bodyResult.status === 'invalid') {
          return errorResponse(400, 'INVALID_JSON', 'Request body must be valid JSON.');
        }

        const parsed = validateExclusionsSchema.safeParse(bodyResult.value);
        if (!parsed.success) {
          return errorResponse(
            400,
            'VALIDATION_ERROR',
            'Please correct the exclusion details and try again.',
            zodFieldErrors(parsed.error),
          );
        }

        const feasibility = checkExclusionFeasibility({
          participantIds: parsed.data.participantIds,
          exclusions: parsed.data.exclusions,
        });
        if (feasibility.feasible) {
          return jsonResponse({ feasible: true }, { status: 200 });
        }
        return jsonResponse(buildFeasibilityFailureBody(feasibility), { status: 422 });
      } catch {
        return errorResponse(500, 'INTERNAL_ERROR', 'The request could not be completed.');
      }
    },

    async replace(request: Request, groupId: string) {
      try {
        const auth = await requireUser(request);
        if (auth instanceof Response) return auth;

        const parsedGroupId = uuidSchema.safeParse(groupId);
        if (!parsedGroupId.success) {
          return errorResponse(400, 'INVALID_GROUP_ID', 'Invalid group identifier.');
        }

        const bodyResult = await readJsonBody(request, MAX_EXCLUSION_REQUEST_BYTES);
        if (bodyResult.status === 'too_large') {
          return errorResponse(
            400,
            'VALIDATION_ERROR',
            'Please correct the exclusion rules and try again.',
            { _root: ['Request body must be no larger than 1 MiB.'] },
          );
        }
        if (bodyResult.status === 'invalid') {
          return errorResponse(400, 'INVALID_JSON', 'Request body must be valid JSON.');
        }

        const parsed = updateExclusionsSchema.safeParse(
          normalizeGroupExclusionBody(bodyResult.value),
        );
        if (!parsed.success) {
          return errorResponse(
            400,
            'VALIDATION_ERROR',
            'Please correct the exclusion rules and try again.',
            zodFieldErrors(parsed.error),
          );
        }

        const result = await replaceExclusions(deps.store, parsedGroupId.data, auth.id, {
          excludeMode: parsed.data.excludeMode,
          rules: parsed.data.rules,
        });
        return jsonResponse({ feasible: true, rules: result.rules }, { status: 200 });
      } catch (error) {
        return serviceErrorResponse(error);
      }
    },
  };
}
