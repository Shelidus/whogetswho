import { buildSignInPath } from '@/lib/auth/redirect';

export interface FeasibilityBottleneckInfo {
  giverIds: string[];
  allowedReceiverIds: string[];
}

export interface ApiErrorInfo {
  status: number;
  code: string;
  message: string;
  fieldErrors?: Record<string, string[]>;
  retryAfterSeconds?: number;
  linkReplaced?: boolean;
  feasible?: false;
  reason?: string;
  bottleneck?: FeasibilityBottleneckInfo;
}

export class ApiClientError extends Error {
  constructor(readonly info: ApiErrorInfo) {
    super(info.message);
    this.name = 'ApiClientError';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseFieldErrors(value: unknown): Record<string, string[]> | undefined {
  if (!isRecord(value)) return undefined;
  const entries: Array<[string, string[]]> = [];
  for (const [key, messages] of Object.entries(value)) {
    if (!Array.isArray(messages)) continue;
    const strings = messages.filter((item): item is string => typeof item === 'string');
    if (strings.length > 0) entries.push([key, strings]);
  }
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

function parseBottleneck(value: unknown): FeasibilityBottleneckInfo | undefined {
  if (!isRecord(value)) return undefined;
  if (
    !Array.isArray(value.giverIds) ||
    !value.giverIds.every((id) => typeof id === 'string') ||
    !Array.isArray(value.allowedReceiverIds) ||
    !value.allowedReceiverIds.every((id) => typeof id === 'string')
  ) {
    return undefined;
  }
  return {
    giverIds: value.giverIds,
    allowedReceiverIds: value.allowedReceiverIds,
  };
}

/**
 * Extracts a safe user-facing error contract from API error bodies without
 * assuming any particular shape. Unknown fields are ignored.
 */
export function parseApiErrorBody(value: unknown): Omit<ApiErrorInfo, 'status'> {
  const fallback: Omit<ApiErrorInfo, 'status'> = {
    code: 'UNKNOWN_ERROR',
    message: 'The request could not be completed.',
  };
  if (!isRecord(value)) return fallback;

  // Direct feasibility responses (422) expose `{ feasible: false, reason, ... }`
  // instead of the standard `{ error: { ... } }` envelope.
  if (value.feasible === false && typeof value.reason === 'string' && value.reason.trim()) {
    const reason = value.reason.trim();
    const bottleneck = parseBottleneck(value.bottleneck);
    return {
      code: typeof value.code === 'string' && value.code ? value.code : 'DRAW_INFEASIBLE',
      message: reason,
      feasible: false,
      reason,
      ...(bottleneck ? { bottleneck } : {}),
    };
  }

  const error = isRecord(value.error) ? value.error : {};
  const fieldErrors = parseFieldErrors(error.fieldErrors);
  const result: Omit<ApiErrorInfo, 'status'> = {
    code: typeof error.code === 'string' && error.code ? error.code : fallback.code,
    message:
      typeof error.message === 'string' && error.message.trim()
        ? error.message.trim()
        : fallback.message,
  };
  if (fieldErrors) result.fieldErrors = fieldErrors;
  if (
    typeof value.retryAfterSeconds === 'number' &&
    Number.isFinite(value.retryAfterSeconds) &&
    value.retryAfterSeconds >= 0
  ) {
    result.retryAfterSeconds = Math.max(0, Math.ceil(value.retryAfterSeconds));
  }
  if (value.linkReplaced === true) result.linkReplaced = true;

  // Tolerate feasibility fields nested in an error envelope if a server maps
  // them that way in future.
  if (value.feasible === false) {
    const reason =
      typeof value.reason === 'string' && value.reason.trim()
        ? value.reason.trim()
        : result.message;
    result.feasible = false;
    result.reason = reason;
    const bottleneck = parseBottleneck(value.bottleneck);
    if (bottleneck) result.bottleneck = bottleneck;
  }

  return result;
}

export function getFieldErrorMessage(
  fieldErrors: Record<string, string[]> | undefined,
  field: string,
): string | undefined {
  return fieldErrors?.[field]?.[0];
}

export function getFirstFieldError(
  fieldErrors: Record<string, string[]> | undefined,
): string | undefined {
  if (!fieldErrors) return undefined;
  for (const messages of Object.values(fieldErrors)) {
    if (messages.length > 0) return messages[0];
  }
  return undefined;
}

export function unexpectedResponseError(): ApiClientError {
  return new ApiClientError({
    status: 0,
    code: 'INVALID_RESPONSE',
    message: 'The server returned an unexpected response. Please refresh and check again.',
  });
}

export function networkError(): ApiClientError {
  return new ApiClientError({
    status: 0,
    code: 'NETWORK_ERROR',
    message: 'We could not reach the server. Check your connection and try again.',
  });
}

/**
 * Fetches an API endpoint with same-origin credentials and no-store caching.
 * Throws `ApiClientError` for HTTP/network/invalid-response failures; aborts
 * are rethrown so effect cleanup can ignore them.
 */
export async function requestJson<T = unknown>(
  url: string,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let response: Response;
  try {
    response = await fetch(url, {
      cache: 'no-store',
      credentials: 'same-origin',
      ...init,
      headers,
    });
  } catch (error) {
    if (
      init.signal?.aborted ||
      (error instanceof DOMException && error.name === 'AbortError')
    ) {
      throw error;
    }
    throw networkError();
  }

  let rawText = '';
  try {
    rawText = await response.text();
  } catch {
    rawText = '';
  }

  let value: unknown = null;
  if (rawText.trim().length > 0) {
    try {
      value = JSON.parse(rawText) as unknown;
    } catch {
      value = null;
    }
  }

  if (!response.ok) {
    throw new ApiClientError({ status: response.status, ...parseApiErrorBody(value) });
  }
  if (response.status === 204 || rawText.trim().length === 0) {
    return null as T;
  }
  if (value === null) {
    throw unexpectedResponseError();
  }
  return value as T;
}

export function isUnauthenticatedError(error: unknown): boolean {
  return error instanceof ApiClientError && error.info.status === 401;
}

/** Network, invalid-response, and 5xx failures may have mutated server state. */
export function isAmbiguousFailure(error: unknown): boolean {
  return (
    error instanceof ApiClientError &&
    (error.info.status === 0 || error.info.status >= 500)
  );
}

export function getErrorMessage(error: unknown, fallback?: string): string {
  if (error instanceof ApiClientError) return error.info.message;
  return fallback ?? 'The request could not be completed.';
}

export function redirectToSignIn(nextPath?: string): void {
  if (typeof window === 'undefined') return;
  const target =
    nextPath ?? `${window.location.pathname}${window.location.search}`;
  window.location.assign(buildSignInPath(target));
}
