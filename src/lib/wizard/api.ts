import type { ApiErrorBody } from '@/lib/validation/schemas';
import type { WizardState } from './state';
import { normalizeEmail } from './validation';

export interface WizardOtpRequestSuccess {
  status: 'sent';
  cooldownSeconds: number;
  expiresInSeconds: number;
}

export interface WizardOtpVerifySuccess {
  user: {
    id: string;
    email: string;
    displayName: string | null;
    createdAt: string;
  };
}

export interface WizardGroupCreateSuccess {
  group: {
    id: string;
    type: string;
    status: string;
    title: string;
    occasion: string;
    eventDate: string | null;
    budgetMinor: number | null;
    currency: string;
    description: string | null;
    excludeMode: string;
  };
  participantCount: number;
}

export interface WizardApiFailure {
  ok: false;
  status: number;
  code: string;
  message: string;
  fieldErrors?: Record<string, string[]>;
  retryAfterSeconds?: number;
}

export type WizardApiResult<T> = ({ ok: true } & T) | WizardApiFailure;

type Fetcher = typeof fetch;

interface ApiRequestOptions {
  fetcher?: Fetcher;
}

function getFetcher(options?: ApiRequestOptions): Fetcher {
  return options?.fetcher ?? fetch;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function getApiErrorBody(value: unknown): Partial<ApiErrorBody['error']> & {
  retryAfterSeconds?: number;
} {
  if (!isRecord(value)) return {};
  const error = isRecord(value.error) ? value.error : {};
  const fieldErrors = isRecord(error.fieldErrors)
    ? Object.fromEntries(
        Object.entries(error.fieldErrors).map(([key, messages]) => [
          key,
          Array.isArray(messages)
            ? messages.filter((item): item is string => typeof item === 'string')
            : [],
        ]),
      )
    : undefined;
  return {
    code: typeof error.code === 'string' ? error.code : undefined,
    message: typeof error.message === 'string' ? error.message : undefined,
    ...(fieldErrors ? { fieldErrors } : {}),
    ...(typeof value.retryAfterSeconds === 'number' && Number.isFinite(value.retryAfterSeconds)
      ? { retryAfterSeconds: Math.max(0, Math.ceil(value.retryAfterSeconds)) }
      : {}),
  };
}

function firstFieldErrorMessage(fieldErrors?: Record<string, string[]>): string | undefined {
  if (!fieldErrors) return undefined;
  for (const messages of Object.values(fieldErrors)) {
    if (messages && messages.length > 0) return messages[0];
  }
  return undefined;
}

type PayloadGuard = (payload: Record<string, unknown>) => boolean;

function isRecordWithKey(value: unknown, key: string): Record<string, unknown> | null {
  if (!isRecord(value)) return null;
  const child = value[key];
  return isRecord(child) ? child : null;
}

function isOtpRequestSuccessPayload(payload: Record<string, unknown>): boolean {
  return (
    payload.status === 'sent' &&
    typeof payload.cooldownSeconds === 'number' &&
    Number.isFinite(payload.cooldownSeconds) &&
    payload.cooldownSeconds >= 0 &&
    typeof payload.expiresInSeconds === 'number' &&
    Number.isFinite(payload.expiresInSeconds) &&
    payload.expiresInSeconds >= 0
  );
}

function isOtpVerifySuccessPayload(payload: Record<string, unknown>): boolean {
  const user = isRecordWithKey(payload, 'user');
  return (
    user !== null &&
    typeof user.id === 'string' &&
    typeof user.email === 'string' &&
    (user.displayName === null || typeof user.displayName === 'string') &&
    typeof user.createdAt === 'string'
  );
}

function isGroupCreateSuccessPayload(payload: Record<string, unknown>): boolean {
  const group = isRecordWithKey(payload, 'group');
  return (
    group !== null &&
    typeof group.id === 'string' &&
    typeof group.title === 'string' &&
    typeof payload.participantCount === 'number'
  );
}

async function postJson<T>(
  path: string,
  body: unknown,
  options?: ApiRequestOptions,
  guard?: PayloadGuard,
): Promise<WizardApiResult<T>> {
  const fetcher = getFetcher(options);
  let response: Response;
  try {
    response = await fetcher(path, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      credentials: 'same-origin',
      cache: 'no-store',
      body: JSON.stringify(body),
    });
  } catch {
    return {
      ok: false,
      status: 0,
      code: 'NETWORK_ERROR',
      message: 'We could not connect to the server. Check your connection and try again.',
    };
  }

  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const parsedError = getApiErrorBody(payload);
    const fallbackMessage =
      response.status >= 500
        ? 'The service is temporarily unavailable. Please try again shortly.'
        : 'The request could not be completed. Please try again.';
    const headerRetry = response.headers.get('Retry-After');
    const headerRetrySeconds =
      headerRetry && /^\d+$/.test(headerRetry.trim()) ? Number(headerRetry.trim()) : undefined;
    const fieldMessage = firstFieldErrorMessage(parsedError.fieldErrors);
    return {
      ok: false,
      status: response.status,
      code: parsedError.code ?? 'REQUEST_FAILED',
      message: parsedError.message ?? fieldMessage ?? fallbackMessage,
      ...(parsedError.fieldErrors ? { fieldErrors: parsedError.fieldErrors } : {}),
      ...(parsedError.retryAfterSeconds !== undefined
        ? { retryAfterSeconds: parsedError.retryAfterSeconds }
        : headerRetrySeconds !== undefined
          ? { retryAfterSeconds: headerRetrySeconds }
          : {}),
    };
  }

  if (!isRecord(payload) || (guard && !guard(payload))) {
    return {
      ok: false,
      status: response.status,
      code: 'INVALID_RESPONSE',
      message: 'The server returned an unexpected response. Please try again.',
    };
  }

  return { ok: true, ...(payload as T) };
}

export function requestWizardOtp(
  email: string,
  options?: ApiRequestOptions,
): Promise<WizardApiResult<WizardOtpRequestSuccess>> {
  return postJson<WizardOtpRequestSuccess>(
    '/api/auth/otp/request',
    { email: normalizeEmail(email), purpose: 'create_group' },
    options,
    isOtpRequestSuccessPayload,
  );
}

export function verifyWizardOtp(
  email: string,
  code: string,
  options?: ApiRequestOptions,
): Promise<WizardApiResult<WizardOtpVerifySuccess>> {
  return postJson<WizardOtpVerifySuccess>(
    '/api/auth/otp/verify',
    { email: normalizeEmail(email), code: code.trim(), purpose: 'create_group' },
    options,
    isOtpVerifySuccessPayload,
  );
}

export type ManagedGroupCreatePayload = {
  type: WizardState['groupType'];
  title: string;
  occasion: string;
  eventDate: string | null;
  budgetMinor: number | null;
  currency: 'INR';
  description: string | null;
  excludeMode: 'none' | 'manual';
};

/**
 * Builds the exact metadata-only payload accepted by POST /api/groups.
 * Participants and exclusion rules are intentionally excluded: no backend API
 * exists for them yet, and the server schema is strict.
 */
export function buildManagedGroupCreatePayload(state: WizardState): ManagedGroupCreatePayload {
  return {
    type: state.groupType,
    title: state.groupName.trim(),
    occasion: state.occasion.trim(),
    eventDate: state.eventDate,
    budgetMinor: state.budgetMinor,
    currency: 'INR',
    description: state.invitationMessage.trim() || null,
    excludeMode: state.groupType === 'draw' && state.exclusionMode === 'manual' ? 'manual' : 'none',
  };
}

export function createWizardGroupMetadata(
  state: WizardState,
  options?: ApiRequestOptions,
): Promise<WizardApiResult<WizardGroupCreateSuccess>> {
  return postJson<WizardGroupCreateSuccess>(
    '/api/groups',
    buildManagedGroupCreatePayload(state),
    options,
    isGroupCreateSuccessPayload,
  );
}
