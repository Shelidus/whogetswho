import {
  EXCLUDE_MODES,
  GROUP_NAME_MAX_LENGTH,
  GROUP_STATUSES,
  GROUP_TYPES,
  INVITE_STATUSES,
  MAX_GROUP_BUDGET_MINOR,
  MAX_GROUP_SIZE,
  MESSAGE_MAX_LENGTH,
  MIN_GROUP_SIZE,
  PARTICIPANT_NAME_MAX_LENGTH,
  canonicalizeExclusionRules,
  isOccasionPreset,
  isRealCalendarDate,
  type ApiErrorBody,
} from '@/lib/validation/schemas';
import { getActiveDrawers, getNamedParticipants, normalizeWizardDraft } from './model';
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

export interface WizardFeasibilityBottleneck {
  giverIds: string[];
  allowedReceiverIds: string[];
}

export interface WizardGroupCompletionParticipant {
  id: string;
  clientId: string;
  name: string;
  participatesInDraw: boolean;
  isOrganiser: boolean;
  inviteStatus: string;
  createdAt: string;
  inviteUrl: string;
}

export interface WizardGroupCompletionSuccess {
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
  participants: WizardGroupCompletionParticipant[];
  participantCount: number;
}

export interface WizardApiFailure {
  ok: false;
  status: number;
  code: string;
  message: string;
  fieldErrors?: Record<string, string[]>;
  retryAfterSeconds?: number;
  feasible?: false;
  reason?: string;
  bottleneck?: WizardFeasibilityBottleneck;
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

function getFeasibilityFailureBody(value: unknown): {
  code?: string;
  reason: string;
  bottleneck?: WizardFeasibilityBottleneck;
} | null {
  if (
    !isRecord(value) ||
    value.feasible !== false ||
    typeof value.reason !== 'string' ||
    value.reason.trim().length === 0
  ) {
    return null;
  }

  let bottleneck: WizardFeasibilityBottleneck | undefined;
  if (
    isRecord(value.bottleneck) &&
    Array.isArray(value.bottleneck.giverIds) &&
    value.bottleneck.giverIds.every((id) => typeof id === 'string') &&
    Array.isArray(value.bottleneck.allowedReceiverIds) &&
    value.bottleneck.allowedReceiverIds.every((id) => typeof id === 'string')
  ) {
    bottleneck = {
      giverIds: value.bottleneck.giverIds,
      allowedReceiverIds: value.bottleneck.allowedReceiverIds,
    };
  }

  return {
    ...(typeof value.code === 'string' ? { code: value.code } : {}),
    reason: value.reason,
    ...(bottleneck ? { bottleneck } : {}),
  };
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

function isStringWithinLength(value: unknown, min: number, max: number): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return trimmed.length >= min && trimmed.length <= max;
}

function isOneOf<T extends string>(value: unknown, options: readonly T[]): value is T {
  return typeof value === 'string' && (options as readonly string[]).includes(value);
}

function isValidIsoTimestamp(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 64 &&
    !Number.isNaN(Date.parse(value))
  );
}

function isHttpUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 2048) return false;
  try {
    const parsed = new URL(value);
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      !parsed.username &&
      !parsed.password
    );
  } catch {
    return false;
  }
}

function isValidCompletionGroup(group: Record<string, unknown>): boolean {
  if (
    !isStringWithinLength(group.id, 1, 128) ||
    !isOneOf(group.type, GROUP_TYPES) ||
    !isOneOf(group.status, GROUP_STATUSES) ||
    !isStringWithinLength(group.title, 1, GROUP_NAME_MAX_LENGTH) ||
    typeof group.occasion !== 'string' ||
    !isOccasionPreset(group.occasion) ||
    typeof group.eventDate !== 'string' ||
    !isRealCalendarDate(group.eventDate) ||
    typeof group.budgetMinor !== 'number' ||
    !Number.isFinite(group.budgetMinor) ||
    !Number.isInteger(group.budgetMinor) ||
    group.budgetMinor < 0 ||
    group.budgetMinor > MAX_GROUP_BUDGET_MINOR ||
    typeof group.currency !== 'string' ||
    !/^[A-Z]{3}$/.test(group.currency) ||
    !isStringWithinLength(group.description, 1, MESSAGE_MAX_LENGTH) ||
    !isOneOf(group.excludeMode, EXCLUDE_MODES)
  ) {
    return false;
  }
  return group.type !== 'wishlist_only' || group.excludeMode === 'none';
}

function isGroupCompletionSuccessPayload(payload: Record<string, unknown>): boolean {
  const group = isRecordWithKey(payload, 'group');
  if (group === null || !isValidCompletionGroup(group)) return false;
  if (
    typeof payload.participantCount !== 'number' ||
    !Number.isInteger(payload.participantCount) ||
    payload.participantCount < MIN_GROUP_SIZE ||
    payload.participantCount > MAX_GROUP_SIZE ||
    !Array.isArray(payload.participants) ||
    payload.participants.length !== payload.participantCount
  ) {
    return false;
  }

  const seenIds = new Set<string>();
  const seenClientIds = new Set<string>();
  let organiserCount = 0;

  for (const participant of payload.participants) {
    if (!isRecord(participant)) return false;
    if (
      !isStringWithinLength(participant.id, 1, 128) ||
      !isStringWithinLength(participant.clientId, 1, 64) ||
      !isStringWithinLength(participant.name, 1, PARTICIPANT_NAME_MAX_LENGTH) ||
      typeof participant.participatesInDraw !== 'boolean' ||
      typeof participant.isOrganiser !== 'boolean' ||
      !isOneOf(participant.inviteStatus, INVITE_STATUSES) ||
      !isValidIsoTimestamp(participant.createdAt) ||
      !isHttpUrl(participant.inviteUrl)
    ) {
      return false;
    }
    if (seenIds.has(participant.id) || seenClientIds.has(participant.clientId)) return false;
    seenIds.add(participant.id);
    seenClientIds.add(participant.clientId);
    if (participant.isOrganiser) organiserCount += 1;
  }

  return organiserCount === 1;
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
    if (response.status === 422) {
      const feasibility = getFeasibilityFailureBody(payload);
      if (feasibility) {
        return {
          ok: false,
          status: response.status,
          code: feasibility.code ?? 'INFEASIBLE',
          message: feasibility.reason,
          feasible: false,
          reason: feasibility.reason,
          ...(feasibility.bottleneck ? { bottleneck: feasibility.bottleneck } : {}),
        };
      }
    }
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

export type GroupCompletionPayload = {
  type: WizardState['groupType'];
  title: string;
  occasion: string;
  eventDate: string | null;
  budgetMinor: number | null;
  currency: 'INR';
  description: string;
  excludeMode: 'none' | 'manual';
  exclusionDirection: WizardState['exclusionDirection'];
  participants: Array<{
    clientId: string;
    name: string;
    email?: string;
    participatesInDraw: boolean;
    isOrganiser: boolean;
  }>;
  exclusions: Array<{
    giverId: string;
    excludedId: string;
    direction: WizardState['exclusionDirection'];
  }>;
};

/**
 * Builds the strict atomic-completion payload from the normalized wizard draft.
 * Only named participants (blank slots omitted) and local client IDs are sent;
 * server-owned IDs/status/tokens, OTP codes, and the organiser email are never
 * included (the server derives the organiser identity/email from the session).
 */
export function buildGroupCompletionPayload(state: WizardState): GroupCompletionPayload {
  const normalizedState = normalizeWizardDraft(state);
  const namedParticipants = getNamedParticipants(normalizedState);
  const activeIds = new Set(getActiveDrawers(normalizedState).map((participant) => participant.id));
  const excludeMode =
    normalizedState.groupType === 'draw' && normalizedState.exclusionMode === 'manual'
      ? 'manual'
      : 'none';
  const filteredExclusions =
    excludeMode === 'manual'
      ? normalizedState.exclusions.filter(
          (rule) =>
            rule.giverId !== rule.excludedId &&
            activeIds.has(rule.giverId) &&
            activeIds.has(rule.excludedId),
        )
      : [];
  let exclusions: GroupCompletionPayload['exclusions'] = [];
  if (filteredExclusions.length > 0) {
    try {
      exclusions = canonicalizeExclusionRules(filteredExclusions);
    } catch {
      // Invalid/overlapping rules are rejected by wizard validation and the
      // strict server schema; preserve them for the server to report.
      exclusions = filteredExclusions;
    }
  }

  return {
    type: normalizedState.groupType,
    title: normalizedState.groupName.trim(),
    occasion: normalizedState.occasion.trim(),
    eventDate: normalizedState.eventDate,
    budgetMinor: normalizedState.budgetMinor,
    currency: 'INR',
    description: normalizedState.invitationMessage.trim(),
    excludeMode,
    exclusionDirection: normalizedState.exclusionDirection,
    participants: namedParticipants.map((participant) => ({
      clientId: participant.id,
      name: participant.name.trim(),
      ...(!participant.isOrganiser && participant.email?.trim()
        ? { email: participant.email.trim() }
        : {}),
      participatesInDraw: participant.participatesInDraw,
      isOrganiser: participant.isOrganiser,
    })),
    exclusions,
  };
}

export function completeWizardGroup(
  state: WizardState,
  options?: ApiRequestOptions,
): Promise<WizardApiResult<WizardGroupCompletionSuccess>> {
  return postJson<WizardGroupCompletionSuccess>(
    '/api/groups/complete',
    buildGroupCompletionPayload(state),
    options,
    isGroupCompletionSuccessPayload,
  );
}
