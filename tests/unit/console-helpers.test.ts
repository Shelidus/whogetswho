import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildExclusionsPayload,
  countActiveDrawers,
  makeDraftExclusionRule,
  normalizeManagedExcludeMode,
  toDraftExclusionRules,
} from '@/lib/console/exclusions';
import type { ConsoleParticipant } from '@/lib/console/types';
import {
  ApiClientError,
  getErrorMessage,
  getFieldErrorMessage,
  isAmbiguousFailure,
  isUnauthenticatedError,
  parseApiErrorBody,
  requestJson,
} from '@/lib/api-client';

function makeParticipant(overrides: Partial<ConsoleParticipant> = {}): ConsoleParticipant {
  return {
    id: 'p1',
    name: 'Alex',
    hasEmail: true,
    participatesInDraw: true,
    isOrganiser: false,
    inviteStatus: 'pending',
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('console exclusion helpers', () => {
  it('converts saved rules to draft rules and creates defaults', () => {
    const draft = toDraftExclusionRules([
      { giverId: 'p1', excludedId: 'p2', direction: 'mutual' },
      { giverId: 'p3', excludedId: 'p4', direction: 'one_way' },
    ]);
    expect(draft).toEqual([
      { key: 'saved-0', giverId: 'p1', excludedId: 'p2', direction: 'mutual' },
      { key: 'saved-1', giverId: 'p3', excludedId: 'p4', direction: 'one_way' },
    ]);

    expect(makeDraftExclusionRule('new-1')).toEqual({
      key: 'new-1',
      giverId: '',
      excludedId: '',
      direction: 'mutual',
    });
    expect(makeDraftExclusionRule('new-2', { direction: 'one_way', giverId: 'p1' })).toEqual({
      key: 'new-2',
      giverId: 'p1',
      excludedId: '',
      direction: 'one_way',
    });
  });

  it('counts only active drawing participants and normalizes unsupported modes to none', () => {
    expect(
      countActiveDrawers([
        makeParticipant({ id: 'p1', participatesInDraw: true }),
        makeParticipant({ id: 'p2', participatesInDraw: false }),
        makeParticipant({ id: 'p3', participatesInDraw: true }),
      ]),
    ).toBe(2);
    expect(normalizeManagedExcludeMode('manual')).toBe('manual');
    expect(normalizeManagedExcludeMode('none')).toBe('none');
    expect(normalizeManagedExcludeMode('previous_draw')).toBe('none');
  });

  it('builds validated none/manual payloads before server-authoritative checks', () => {
    expect(
      buildExclusionsPayload('none', [
        makeDraftExclusionRule('k', { giverId: 'p1', excludedId: 'p2' }),
      ]),
    ).toEqual({ ok: true, payload: { excludeMode: 'none', rules: [] } });

    expect(
      buildExclusionsPayload('manual', [
        makeDraftExclusionRule('k1', { giverId: 'p1', excludedId: 'p2' }),
        makeDraftExclusionRule('k2', {
          giverId: 'p3',
          excludedId: 'p4',
          direction: 'one_way',
        }),
      ]),
    ).toEqual({
      ok: true,
      payload: {
        excludeMode: 'manual',
        rules: [
          { giverId: 'p1', excludedId: 'p2', direction: 'mutual' },
          { giverId: 'p3', excludedId: 'p4', direction: 'one_way' },
        ],
      },
    });

    expect(buildExclusionsPayload('manual', [makeDraftExclusionRule('k')]).ok).toBe(false);
    expect(
      buildExclusionsPayload('manual', [
        makeDraftExclusionRule('k', { giverId: 'p1', excludedId: 'p1' }),
      ]).ok,
    ).toBe(false);
    expect(
      buildExclusionsPayload('manual', [
        makeDraftExclusionRule('k1', { giverId: 'p1', excludedId: 'p2' }),
        makeDraftExclusionRule('k2', { giverId: 'p1', excludedId: 'p2' }),
      ]).ok,
    ).toBe(false);
  });
});

describe('API client error parsing', () => {
  it('parses direct feasibility failure bodies without assuming the standard envelope', () => {
    const parsed = parseApiErrorBody({
      feasible: false,
      reason: 'These exclusions make a fair draw impossible.',
      code: 'INFEASIBLE',
      bottleneck: { giverIds: ['p1'], allowedReceiverIds: [] },
    });
    expect(parsed).toEqual({
      code: 'INFEASIBLE',
      message: 'These exclusions make a fair draw impossible.',
      feasible: false,
      reason: 'These exclusions make a fair draw impossible.',
      bottleneck: { giverIds: ['p1'], allowedReceiverIds: [] },
    });
  });

  it('parses standard errors, field errors, retry-after, and linkReplaced flags', () => {
    const parsed = parseApiErrorBody({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Please correct the details.',
        fieldErrors: { name: ['Enter a name.'], ignored: [42] },
      },
      retryAfterSeconds: 12.2,
      linkReplaced: true,
    });
    expect(parsed).toEqual({
      code: 'VALIDATION_ERROR',
      message: 'Please correct the details.',
      fieldErrors: { name: ['Enter a name.'] },
      retryAfterSeconds: 13,
      linkReplaced: true,
    });
    expect(getFieldErrorMessage(parsed.fieldErrors, 'name')).toBe('Enter a name.');
    expect(getFieldErrorMessage(parsed.fieldErrors, 'missing')).toBeUndefined();
    expect(parseApiErrorBody('not-an-object').code).toBe('UNKNOWN_ERROR');
    expect(parseApiErrorBody(null).message).toBe('The request could not be completed.');
  });

  it('classifies unauthenticated and ambiguous failures', () => {
    const unauthenticated = new ApiClientError({
      status: 401,
      code: 'UNAUTHENTICATED',
      message: 'Sign in is required.',
    });
    const serverError = new ApiClientError({
      status: 503,
      code: 'INVITE_DELIVERY_FAILED',
      message: 'Delivery failed.',
      linkReplaced: true,
    });
    const validationError = new ApiClientError({
      status: 400,
      code: 'VALIDATION_ERROR',
      message: 'Bad input.',
    });
    expect(isUnauthenticatedError(unauthenticated)).toBe(true);
    expect(isAmbiguousFailure(serverError)).toBe(true);
    expect(isAmbiguousFailure(new ApiClientError({ status: 0, code: 'NETWORK_ERROR', message: 'x' }))).toBe(true);
    expect(isAmbiguousFailure(validationError)).toBe(false);
    expect(getErrorMessage(validationError)).toBe('Bad input.');
    expect(getErrorMessage(new Error('hidden'), 'Fallback')).toBe('Fallback');
  });
});

describe('requestJson', () => {
  it('uses same-origin credentials, no-store caching, and JSON headers for bodies', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(input).toBe('/api/groups');
      expect(init?.cache).toBe('no-store');
      expect(init?.credentials).toBe('same-origin');
      expect((init?.headers as Headers).get('content-type')).toBe('application/json');
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(requestJson('/api/groups', { method: 'POST', body: '{}' })).resolves.toEqual({
      ok: true,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('throws ApiClientError with parsed server errors and handles 204 responses', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            error: { code: 'GROUP_NOT_FOUND', message: 'Group not found.' },
          }),
          { status: 404, headers: { 'content-type': 'application/json' } },
        ),
      ),
    );
    await expect(requestJson('/api/groups/x')).rejects.toMatchObject({
      name: 'ApiClientError',
      info: { status: 404, code: 'GROUP_NOT_FOUND', message: 'Group not found.' },
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 204 })),
    );
    await expect(requestJson('/api/x', { method: 'DELETE' })).resolves.toBeNull();
  });

  it('throws INVALID_RESPONSE for malformed success JSON and rethrows aborts', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('not json', { status: 200 })),
    );
    await expect(requestJson('/api/x')).rejects.toMatchObject({
      info: { code: 'INVALID_RESPONSE' },
    });

    const abortError = new DOMException('aborted', 'AbortError');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw abortError;
      }),
    );
    const controller = new AbortController();
    await expect(requestJson('/api/x', { signal: controller.signal })).rejects.toBe(abortError);
  });

  it('maps network failures to ApiClientError NETWORK_ERROR', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('fetch failed');
      }),
    );
    await expect(requestJson('/api/x')).rejects.toMatchObject({
      info: { status: 0, code: 'NETWORK_ERROR' },
    });
  });
});
