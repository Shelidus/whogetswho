import { describe, expect, it } from 'vitest';
import {
  buildGroupCompletionPayload,
  buildManagedGroupCreatePayload,
  completeWizardGroup,
  createWizardGroupMetadata,
  requestWizardOtp,
  verifyWizardOtp,
} from '@/lib/wizard/api';
import {
  addParticipantSlotBatch,
  applyWizardPatch,
  prepareDraftForStep,
  setGiverExclusions,
  upsertOrganiser,
} from '@/lib/wizard/model';
import { readStepFromSearch, resolveInitialStep, withStepParam } from '@/lib/wizard/navigation';
import {
  clearWizardDraft,
  clearWizardDraftForCompletion,
  getSessionStorageSafely,
  loadWizardDraft,
  loadWizardDraftForHydration,
  saveWizardDraft,
  WIZARD_COMPLETION_MARKER_KEY,
  type WizardStorageLike,
} from '@/lib/wizard/persistence';
import { selectEventOccasion, selectGroupName } from '@/lib/wizard/review';
import {
  createInitialWizardState,
  parseWizardState,
  serializeWizardState,
  WIZARD_STORAGE_KEY,
  wizardReducer,
  type WizardState,
} from '@/lib/wizard/state';
import {
  canReachWizardStep,
  getSafeWizardStep,
  isWizardStepValid,
  validateWizardStep,
} from '@/lib/wizard/validation';

class MemoryStorage implements WizardStorageLike {
  private readonly store = new Map<string, string>();
  throwOnGet = false;
  throwOnSet = false;
  throwOnRemove = false;

  getItem(key: string): string | null {
    if (this.throwOnGet) throw new Error('Storage unavailable');
    return this.store.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    if (this.throwOnSet) throw new Error('Quota exceeded');
    this.store.set(key, value);
  }

  removeItem(key: string): void {
    if (this.throwOnRemove) throw new Error('Storage unavailable');
    this.store.delete(key);
  }

  raw(key: string): string | null {
    return this.store.get(key) ?? null;
  }
}

function hydrate(restored: Partial<WizardState> | null): WizardState {
  return applyWizardPatch(
    wizardReducer(createInitialWizardState(), {
      type: 'hydrate',
      state: restored ?? {},
    }),
    {},
  );
}

function completeDraftThroughStepSeven(): WizardState {
  let state = createInitialWizardState();

  state = applyWizardPatch(state, {
    participants: upsertOrganiser(state.participants, 'Alex', true),
  });
  expect(validateWizardStep(state, 0).valid).toBe(true);
  state = wizardReducer(state, { type: 'next-step' });

  state = prepareDraftForStep(state, 1);
  state = addParticipantSlotBatch(state);
  expect(state.participants).toHaveLength(6);
  const names = ['Alex', 'Sam', 'Jordan', 'Taylor'];
  state = applyWizardPatch(state, {
    participants: state.participants.map((entry, index) => ({
      ...entry,
      name: names[index] ?? '',
      participatesInDraw: true,
    })),
  });
  expect(validateWizardStep(state, 1).valid).toBe(true);
  state = wizardReducer(state, { type: 'next-step' });

  const [organiserEntry, sam] = state.participants;
  expect(organiserEntry?.id).toBe('organiser');
  expect(sam?.id).toBeDefined();
  state = applyWizardPatch(state, {
    exclusionMode: 'manual',
    exclusions: setGiverExclusions([], organiserEntry!.id, [sam!.id], 'mutual'),
  });
  expect(validateWizardStep(state, 2).valid).toBe(true);
  state = wizardReducer(state, { type: 'next-step' });

  state = applyWizardPatch(state, selectEventOccasion(state, 'Secret Santa'));
  state = applyWizardPatch(state, selectGroupName(state, 'Winter Team Exchange'));
  expect(validateWizardStep(state, 3).valid).toBe(true);
  state = wizardReducer(state, { type: 'next-step' });

  state = applyWizardPatch(state, { eventDate: '2026-12-25' });
  expect(validateWizardStep(state, 4).valid).toBe(true);
  state = wizardReducer(state, { type: 'next-step' });

  state = applyWizardPatch(state, { budgetMinor: 200_000 });
  expect(validateWizardStep(state, 5).valid).toBe(true);
  state = wizardReducer(state, { type: 'next-step' });

  expect(validateWizardStep(state, 6).valid).toBe(true);
  state = wizardReducer(state, { type: 'next-step' });

  state = applyWizardPatch(state, { organiserEmail: 'Organiser@Example.com' });
  expect(validateWizardStep(state, 7).valid).toBe(true);
  state = wizardReducer(state, { type: 'next-step' });
  expect(state.currentStep).toBe(8);
  return state;
}

describe('wizard navigation, validation, and draft persistence flow', () => {
  it('completes the nine-step flow and restores the draft after reload', () => {
    let state = completeDraftThroughStepSeven();
    expect(state.groupName).toBe('Winter Team Exchange');
    expect(state.invitationMessage).toContain('Winter Team Exchange');
    expect(state.participants.filter((entry) => entry.name.trim().length > 0)).toHaveLength(4);

    state = applyWizardPatch(state, { otpCode: '123456' });
    expect(isWizardStepValid(state, 8)).toBe(true);
    expect(canReachWizardStep(state, 8)).toBe(true);

    const storage = new MemoryStorage();
    expect(saveWizardDraft(storage, state)).toBe(true);
    expect(storage.raw(WIZARD_STORAGE_KEY)).not.toContain('123456');

    const restored = loadWizardDraft(storage);
    expect(restored).not.toBeNull();
    expect(restored?.currentStep).toBe(8);
    expect(restored?.groupName).toBe('Winter Team Exchange');
    expect(restored?.eventDate).toBe('2026-12-25');
    expect(restored?.budgetMinor).toBe(200_000);
    expect(restored?.organiserEmail).toBe('Organiser@Example.com');
    expect(restored?.exclusionMode).toBe('manual');
    expect(restored?.exclusionDirection).toBe('mutual');
    expect(restored?.exclusions).toHaveLength(1);
    expect(restored?.otpCode).toBe('');

    const hydrated = hydrate(restored);
    expect(hydrated.currentStep).toBe(0);
    expect(hydrated.participants).toEqual(state.participants);
    expect(hydrated.exclusions).toEqual(state.exclusions);
    expect(hydrated.invitationMessage).toBe(state.invitationMessage);
    const requested = resolveInitialStep('?step=8', restored);
    expect(requested).toBe(8);
    expect(getSafeWizardStep(hydrated, requested)).toBe(8);
  });

  it('preserves values when revisiting and editing earlier steps', () => {
    let state = completeDraftThroughStepSeven();
    state = wizardReducer(state, { type: 'go-to-step', step: 3 });
    state = applyWizardPatch(state, { groupName: 'Updated Celebration' });
    expect(state.groupName).toBe('Updated Celebration');
    expect(state.budgetMinor).toBe(200_000);
    expect(state.eventDate).toBe('2026-12-25');
    expect(state.participants).toHaveLength(6);
    expect(state.exclusions).toHaveLength(1);

    state = wizardReducer(state, { type: 'go-to-step', step: 8 });
    expect(state.currentStep).toBe(8);
    expect(state.groupName).toBe('Updated Celebration');

    state = wizardReducer(state, { type: 'previous-step' });
    expect(state.currentStep).toBe(7);
    expect(state.groupName).toBe('Updated Celebration');
  });

  it('blocks direct/future steps and safely clamps after earlier edits', () => {
    let state = completeDraftThroughStepSeven();
    expect(canReachWizardStep(state, 8)).toBe(true); // OTP is entered on step 8 itself.

    // Editing participants down to an invalid group invalidates step 1 and later steps.
    state = applyWizardPatch(state, {
      participants: state.participants.filter((entry) => entry.isOrganiser || entry.name === 'Sam'),
    });
    expect(validateWizardStep(state, 1).valid).toBe(false);
    expect(canReachWizardStep(state, 2)).toBe(false);
    expect(getSafeWizardStep(state, 8)).toBe(1);
    expect(getSafeWizardStep(state, 1)).toBe(1);
    expect(getSafeWizardStep(state, 0)).toBe(0);

    const restoredStep = resolveInitialStep('?step=8', {
      ...state,
      currentStep: 8,
    });
    expect(restoredStep).toBe(8);
    expect(getSafeWizardStep(state, restoredStep)).toBe(1);
    expect(withStepParam('https://example.com/create?source=home&step=8', 1)).toBe(
      'https://example.com/create?source=home&step=1',
    );
    expect(readStepFromSearch('?step=8')).toBe(8);
  });

  it('only permits a safe explicit URL step after prerequisites are valid', () => {
    const initial = createInitialWizardState();
    expect(resolveInitialStep('?step=6', null)).toBe(6);
    expect(getSafeWizardStep(initial, 6)).toBe(0);

    const organiserOnly = applyWizardPatch(initial, {
      participants: upsertOrganiser([], 'Alex', true),
    });
    expect(getSafeWizardStep(organiserOnly, 6)).toBe(1);

    const full = completeDraftThroughStepSeven();
    expect(getSafeWizardStep(full, 8)).toBe(8);
    expect(getSafeWizardStep(full, 4)).toBe(4);
  });

  it('handles storage failures without throwing and keeps drafts bounded to local storage', () => {
    const state = createInitialWizardState();
    const storage = new MemoryStorage();
    expect(loadWizardDraft(storage)).toBeNull();

    storage.setItem(WIZARD_STORAGE_KEY, 'not-json');
    expect(loadWizardDraft(storage)).toBeNull();

    const savedState = applyWizardPatch(state, {
      participants: upsertOrganiser([], 'Alex', true),
      otpCode: '654321',
    });
    expect(saveWizardDraft(storage, savedState)).toBe(true);
    const loaded = loadWizardDraft(storage);
    expect(loaded?.participants?.[0]?.name).toBe('Alex');
    expect(loaded?.otpCode).toBe('');

    expect(clearWizardDraft(storage)).toBe(true);
    expect(loadWizardDraft(storage)).toBeNull();

    storage.throwOnGet = true;
    expect(loadWizardDraft(storage)).toBeNull();
    storage.throwOnGet = false;
    storage.throwOnSet = true;
    expect(saveWizardDraft(storage, savedState)).toBe(false);
    storage.throwOnSet = false;
    storage.throwOnRemove = true;
    expect(clearWizardDraft(storage)).toBe(false);

    expect(loadWizardDraft(null)).toBeNull();
    expect(saveWizardDraft(undefined, savedState)).toBe(false);
    expect(clearWizardDraft(null)).toBe(false);

    expect(JSON.parse(serializeWizardState(savedState)).otpCode).toBe('');
    expect(parseWizardState(serializeWizardState(savedState))?.otpCode).toBe('');
  });

  it('handles draft-clear failures after completion without claiming the draft was cleared', () => {
    const state = completeDraftThroughStepSeven();
    const clearedStorage = new MemoryStorage();
    saveWizardDraft(clearedStorage, state);
    expect(clearWizardDraftForCompletion(clearedStorage)).toBe('cleared');
    expect(loadWizardDraft(clearedStorage)).toBeNull();

    const resetStorage = new MemoryStorage();
    saveWizardDraft(resetStorage, state);
    resetStorage.throwOnRemove = true;
    expect(clearWizardDraftForCompletion(resetStorage)).toBe('reset');
    const blankDraft = loadWizardDraft(resetStorage);
    expect(blankDraft?.groupName ?? '').toBe('');
    expect(blankDraft?.participants ?? []).toEqual([]);
    expect(blankDraft?.eventDate ?? null).toBeNull();

    const blockedValues = new Map<string, string>([
      [WIZARD_STORAGE_KEY, serializeWizardState(state)],
    ]);
    const blockedStorage: WizardStorageLike = {
      getItem(key) {
        return blockedValues.get(key) ?? null;
      },
      setItem(key, value) {
        if (key === WIZARD_STORAGE_KEY) throw new Error('Draft write blocked');
        blockedValues.set(key, value);
      },
      removeItem(key) {
        if (key === WIZARD_STORAGE_KEY) throw new Error('Draft removal blocked');
        blockedValues.delete(key);
      },
    };
    expect(clearWizardDraftForCompletion(blockedStorage)).toBe('blocked');
    expect(blockedValues.has(WIZARD_COMPLETION_MARKER_KEY)).toBe(true);
    const hydration = loadWizardDraftForHydration(blockedStorage);
    expect(hydration).toEqual({ restored: null, blockedByCompletion: true });
    expect(loadWizardDraft(blockedStorage)?.groupName).toBe('Winter Team Exchange');

    const failedStorage = new MemoryStorage();
    saveWizardDraft(failedStorage, state);
    failedStorage.throwOnRemove = true;
    failedStorage.throwOnSet = true;
    expect(clearWizardDraftForCompletion(failedStorage)).toBe('failed');
    expect(clearWizardDraftForCompletion(null)).toBe('failed');

    expect(loadWizardDraftForHydration(clearedStorage)).toEqual({
      restored: null,
      blockedByCompletion: false,
    });
    expect(getSessionStorageSafely()).toBeNull();
  });

  it('drops stale exclusions when participants are edited in a later visit', () => {
    let state = completeDraftThroughStepSeven();
    expect(state.exclusions).toHaveLength(1);
    state = applyWizardPatch(state, {
      participants: state.participants.map((entry) =>
        entry.name === 'Sam' ? { ...entry, name: '' } : entry,
      ),
    });
    // Three active drawers are still a valid draw, but exclusions now require four.
    expect(state.exclusions).toEqual([]);
    expect(isWizardStepValid(state, 1)).toBe(true);

    state = applyWizardPatch(state, {
      participants: state.participants.map((entry) =>
        entry.name === 'Jordan' ? { ...entry, name: '' } : entry,
      ),
    });
    expect(isWizardStepValid(state, 1)).toBe(false);
  });

  it('restores valid drafts when storage has a stale step and partial data', () => {
    const storage = new MemoryStorage();
    const full = completeDraftThroughStepSeven();
    storage.setItem(WIZARD_STORAGE_KEY, serializeWizardState({ ...full, currentStep: 7 }));
    const restored = loadWizardDraft(storage);
    const hydrated = hydrate(restored);
    const requested = resolveInitialStep('', restored);
    expect(requested).toBe(7);
    expect(getSafeWizardStep(hydrated, requested)).toBe(7);
    expect(hydrated.groupName).toBe('Winter Team Exchange');
  });
});

interface CapturedRequest {
  url: string;
  init?: RequestInit;
}

function makeJsonResponse(body: unknown, status = 200, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

function makeFetcher(
  handler: (request: CapturedRequest) => Response | Promise<Response>,
  requests: CapturedRequest[],
): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request: CapturedRequest = { url: String(input), init };
    requests.push(request);
    return handler(request);
  }) as typeof fetch;
}

function parseBody(init?: RequestInit): unknown {
  return JSON.parse(String(init?.body ?? 'null'));
}

describe('wizard API client contracts', () => {
  it('requests the project six-digit OTP with normalized email and create_group purpose', async () => {
    const requests: CapturedRequest[] = [];
    const fetcher = makeFetcher(
      () =>
        makeJsonResponse({
          status: 'sent',
          cooldownSeconds: 60,
          expiresInSeconds: 600,
        }),
      requests,
    );

    const result = await requestWizardOtp('  Organiser@Example.com ', { fetcher });
    expect(result).toEqual({
      ok: true,
      status: 'sent',
      cooldownSeconds: 60,
      expiresInSeconds: 600,
    });
    expect(requests).toHaveLength(1);
    expect(requests[0]?.url).toBe('/api/auth/otp/request');
    expect(requests[0]?.init?.method).toBe('POST');
    expect(requests[0]?.init?.credentials).toBe('same-origin');
    expect(parseBody(requests[0]?.init)).toEqual({
      email: 'organiser@example.com',
      purpose: 'create_group',
    });
  });

  it('verifies the exact six-digit OTP against the existing verify endpoint', async () => {
    const requests: CapturedRequest[] = [];
    const fetcher = makeFetcher(
      () =>
        makeJsonResponse({
          user: {
            id: '6b0e4e5a-7c5a-4f6b-8c1f-6f8a1f2c9d10',
            email: 'organiser@example.com',
            displayName: null,
            createdAt: '2026-12-21T10:00:00.000Z',
          },
        }),
      requests,
    );

    const result = await verifyWizardOtp('Organiser@Example.com', ' 123456 ', { fetcher });
    expect(result.ok).toBe(true);
    expect(requests[0]?.url).toBe('/api/auth/otp/verify');
    expect(parseBody(requests[0]?.init)).toEqual({
      email: 'organiser@example.com',
      code: '123456',
      purpose: 'create_group',
    });
  });

  it('builds a strict metadata-only group payload and never sends participants', () => {
    const state = completeDraftThroughStepSeven();
    const payload = buildManagedGroupCreatePayload(state);
    expect(payload).toEqual({
      type: 'draw',
      title: 'Winter Team Exchange',
      occasion: 'Secret Santa',
      eventDate: '2026-12-25',
      budgetMinor: 200_000,
      currency: 'INR',
      description: state.invitationMessage.trim(),
      excludeMode: 'manual',
    });
    expect(Object.keys(payload).sort()).toEqual([
      'budgetMinor',
      'currency',
      'description',
      'eventDate',
      'excludeMode',
      'occasion',
      'title',
      'type',
    ]);
    expect('participants' in payload).toBe(false);
    expect('exclusions' in payload).toBe(false);

    const wishlist = buildManagedGroupCreatePayload({
      ...state,
      groupType: 'wishlist_only',
      exclusionMode: 'manual',
      invitationMessage: '   ',
    });
    expect(wishlist.type).toBe('wishlist_only');
    expect(wishlist.excludeMode).toBe('none');
    expect(wishlist.description).toBeNull();
  });

  it('creates only group metadata through POST /api/groups and parses the response', async () => {
    const requests: CapturedRequest[] = [];
    const fetcher = makeFetcher(
      () =>
        makeJsonResponse(
          {
            group: {
              id: 'f4b0b2c8-1d2f-4e1b-9a8b-0b5a7c3d2e11',
              type: 'draw',
              status: 'open',
              title: 'Winter Team Exchange',
              occasion: 'Secret Santa',
              eventDate: '2026-12-25',
              budgetMinor: 200_000,
              currency: 'INR',
              description: 'Invitation',
              excludeMode: 'manual',
            },
            participantCount: 0,
          },
          201,
        ),
      requests,
    );

    const state = completeDraftThroughStepSeven();
    const result = await createWizardGroupMetadata(state, { fetcher });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.group.id).toBe('f4b0b2c8-1d2f-4e1b-9a8b-0b5a7c3d2e11');
      expect(result.participantCount).toBe(0);
    }
    expect(requests[0]?.url).toBe('/api/groups');
    const body = parseBody(requests[0]?.init) as Record<string, unknown>;
    expect(body.participants).toBeUndefined();
    expect(body.exclusions).toBeUndefined();
    expect(body.title).toBe('Winter Team Exchange');
  });

  it('builds the strict atomic completion payload with named local participants only', () => {
    let state = completeDraftThroughStepSeven();
    state = applyWizardPatch(state, {
      participants: state.participants.map((participant) =>
        participant.id === 'participant-1'
          ? { ...participant, email: '  Sam@Example.com ' }
          : participant,
      ),
      otpCode: '123456',
    });

    const payload = buildGroupCompletionPayload(state);
    expect(payload).toEqual({
      type: 'draw',
      title: 'Winter Team Exchange',
      occasion: 'Secret Santa',
      eventDate: '2026-12-25',
      budgetMinor: 200_000,
      currency: 'INR',
      description: state.invitationMessage.trim(),
      excludeMode: 'manual',
      exclusionDirection: 'mutual',
      participants: [
        { clientId: 'organiser', name: 'Alex', participatesInDraw: true, isOrganiser: true },
        {
          clientId: 'participant-1',
          name: 'Sam',
          email: 'Sam@Example.com',
          participatesInDraw: true,
          isOrganiser: false,
        },
        {
          clientId: 'participant-2',
          name: 'Jordan',
          participatesInDraw: true,
          isOrganiser: false,
        },
        {
          clientId: 'participant-3',
          name: 'Taylor',
          participatesInDraw: true,
          isOrganiser: false,
        },
      ],
      exclusions: [{ giverId: 'organiser', excludedId: 'participant-1', direction: 'mutual' }],
    });
    expect(Object.keys(payload).sort()).toEqual([
      'budgetMinor',
      'currency',
      'description',
      'eventDate',
      'excludeMode',
      'exclusionDirection',
      'exclusions',
      'occasion',
      'participants',
      'title',
      'type',
    ]);
    expect(payload.participants).toHaveLength(4);
    expect(payload.participants[0]).not.toHaveProperty('email');
    for (const participant of payload.participants) {
      expect(
        Object.keys(participant).every((key) =>
          ['clientId', 'name', 'email', 'participatesInDraw', 'isOrganiser'].includes(key),
        ),
      ).toBe(true);
    }

    const serialized = JSON.stringify(payload);
    expect(serialized).not.toContain('123456');
    expect(serialized).not.toContain('Organiser@Example.com');
    for (const forbiddenKey of [
      'organiserUserId',
      'userId',
      'inviteTokenHash',
      'otpCode',
      'drawnAt',
      'assignments',
      'status',
    ]) {
      expect(serialized).not.toContain(`"${forbiddenKey}"`);
    }
  });

  it('never sends exclusions or an organiser email for wishlist-only drafts', () => {
    const base = completeDraftThroughStepSeven();
    const rawWishlistState: WizardState = {
      ...base,
      groupType: 'wishlist_only',
      exclusionMode: 'manual',
    };
    const payload = buildGroupCompletionPayload(rawWishlistState);

    expect(payload.type).toBe('wishlist_only');
    expect(payload.excludeMode).toBe('none');
    expect(payload.exclusions).toEqual([]);
    expect(payload.participants).toHaveLength(4);
    expect(payload.participants[0]).not.toHaveProperty('email');
  });

  it('submits atomic completion to POST /api/groups/complete and parses one-time invitation URLs', async () => {
    const state = completeDraftThroughStepSeven();
    const requests: CapturedRequest[] = [];
    const completionResponse = {
      group: {
        id: 'f4b0b2c8-1d2f-4e1b-9a8b-0b5a7c3d2e11',
        type: 'draw',
        status: 'open',
        title: 'Winter Team Exchange',
        occasion: 'Secret Santa',
        eventDate: '2026-12-25',
        budgetMinor: 200_000,
        currency: 'INR',
        description: state.invitationMessage.trim(),
        excludeMode: 'manual',
        drawnAt: null,
        createdAt: '2026-12-22T12:00:00.000Z',
        updatedAt: '2026-12-22T12:00:00.000Z',
      },
      participants: ['organiser', 'participant-1', 'participant-2', 'participant-3'].map(
        (clientId, index) => ({
          id: `30000000-0000-4000-8000-00000000000${index + 1}`,
          clientId,
          name: ['Alex', 'Sam', 'Jordan', 'Taylor'][index],
          participatesInDraw: true,
          isOrganiser: index === 0,
          inviteStatus: 'pending',
          createdAt: '2026-12-22T12:00:00.000Z',
          inviteUrl: `https://planner.example.test/i/one-time-token-${index + 1}`,
        }),
      ),
      participantCount: 4,
    };
    const fetcher = makeFetcher(() => makeJsonResponse(completionResponse, 201), requests);

    const result = await completeWizardGroup(state, { fetcher });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.group.id).toBe('f4b0b2c8-1d2f-4e1b-9a8b-0b5a7c3d2e11');
      expect(result.participantCount).toBe(4);
      expect(result.participants.map((participant) => participant.inviteUrl)).toEqual(
        completionResponse.participants.map((participant) => participant.inviteUrl),
      );
    }
    expect(requests).toHaveLength(1);
    expect(requests[0]?.url).toBe('/api/groups/complete');
    expect(requests[0]?.init?.method).toBe('POST');
    expect(requests[0]?.init?.credentials).toBe('same-origin');
    expect(requests[0]?.init?.cache).toBe('no-store');
    expect(parseBody(requests[0]?.init)).toEqual(buildGroupCompletionPayload(state));
    const body = parseBody(requests[0]?.init) as Record<string, unknown>;
    expect(body.otpCode).toBeUndefined();
    expect(body.organiserEmail).toBeUndefined();
    expect(body.organiserUserId).toBeUndefined();
  });

  it('rejects malformed completion success payloads instead of clearing the draft', async () => {
    const makeCompletionResponse = () => ({
      group: {
        id: 'f4b0b2c8-1d2f-4e1b-9a8b-0b5a7c3d2e11',
        type: 'draw',
        status: 'open',
        title: 'Winter Team Exchange',
        occasion: 'Secret Santa',
        eventDate: '2026-12-25',
        budgetMinor: 200_000,
        currency: 'INR',
        description: 'Bring one thoughtful gift for the exchange.',
        excludeMode: 'manual',
      },
      participants: ['organiser', 'participant-1', 'participant-2', 'participant-3'].map(
        (clientId, index) => ({
          id: `30000000-0000-4000-8000-00000000000${index + 1}`,
          clientId,
          name: ['Alex', 'Sam', 'Jordan', 'Taylor'][index],
          participatesInDraw: true,
          isOrganiser: index === 0,
          inviteStatus: 'pending',
          createdAt: '2026-12-22T12:00:00.000Z',
          inviteUrl: `https://planner.example.test/i/one-time-token-${index + 1}`,
        }),
      ),
      participantCount: 4,
    });
    const base = makeCompletionResponse();
    const state = completeDraftThroughStepSeven();
    const variants: Array<{ name: string; payload: unknown }> = [
      { name: 'empty group id', payload: { ...base, group: { ...base.group, id: '' } } },
      {
        name: 'empty title',
        payload: { ...base, group: { ...base.group, title: '   ' } },
      },
      {
        name: 'invalid group type',
        payload: { ...base, group: { ...base.group, type: 'party' } },
      },
      {
        name: 'invalid group status',
        payload: { ...base, group: { ...base.group, status: 'deleted' } },
      },
      {
        name: 'invalid occasion',
        payload: { ...base, group: { ...base.group, occasion: 'Birthday' } },
      },
      {
        name: 'null event date',
        payload: { ...base, group: { ...base.group, eventDate: null } },
      },
      {
        name: 'impossible event date',
        payload: { ...base, group: { ...base.group, eventDate: '2026-02-31' } },
      },
      {
        name: 'null budget',
        payload: { ...base, group: { ...base.group, budgetMinor: null } },
      },
      {
        name: 'negative budget',
        payload: { ...base, group: { ...base.group, budgetMinor: -1 } },
      },
      {
        name: 'fractional budget',
        payload: { ...base, group: { ...base.group, budgetMinor: 1.5 } },
      },
      {
        name: 'over-cap budget',
        payload: { ...base, group: { ...base.group, budgetMinor: 5_000_001 } },
      },
      {
        name: 'empty description',
        payload: { ...base, group: { ...base.group, description: '   ' } },
      },
      {
        name: 'invalid currency',
        payload: { ...base, group: { ...base.group, currency: 'rupee' } },
      },
      {
        name: 'unsupported exclude mode',
        payload: { ...base, group: { ...base.group, excludeMode: 'previous_draw' } },
      },
      {
        name: 'wishlist-only with exclusions mode',
        payload: {
          ...base,
          group: { ...base.group, type: 'wishlist_only', excludeMode: 'manual' },
        },
      },
      {
        name: 'fewer than three participants',
        payload: {
          ...base,
          participants: base.participants.slice(0, 2),
          participantCount: 2,
        },
      },
      {
        name: 'participant count mismatch',
        payload: { ...base, participantCount: 3 },
      },
      {
        name: 'no organiser',
        payload: {
          ...base,
          participants: base.participants.map((participant) => ({
            ...participant,
            isOrganiser: false,
          })),
        },
      },
      {
        name: 'multiple organisers',
        payload: {
          ...base,
          participants: base.participants.map((participant, index) =>
            index === 1 ? { ...participant, isOrganiser: true } : participant,
          ),
        },
      },
      {
        name: 'duplicate participant ids',
        payload: {
          ...base,
          participants: base.participants.map((participant, index) =>
            index === 1 ? { ...participant, id: base.participants[0]!.id } : participant,
          ),
        },
      },
      {
        name: 'duplicate client ids',
        payload: {
          ...base,
          participants: base.participants.map((participant, index) =>
            index === 1
              ? { ...participant, clientId: base.participants[0]!.clientId }
              : participant,
          ),
        },
      },
      {
        name: 'empty participant name',
        payload: {
          ...base,
          participants: base.participants.map((participant, index) =>
            index === 1 ? { ...participant, name: '  ' } : participant,
          ),
        },
      },
      {
        name: 'invalid invite status',
        payload: {
          ...base,
          participants: base.participants.map((participant, index) =>
            index === 1 ? { ...participant, inviteStatus: 'sent' } : participant,
          ),
        },
      },
      {
        name: 'invalid participant createdAt',
        payload: {
          ...base,
          participants: base.participants.map((participant, index) =>
            index === 1 ? { ...participant, createdAt: 'not-a-date' } : participant,
          ),
        },
      },
      {
        name: 'non-http invitation URL',
        payload: {
          ...base,
          participants: base.participants.map((participant, index) =>
            index === 1 ? { ...participant, inviteUrl: 'javascript:alert(1)' } : participant,
          ),
        },
      },
      {
        name: 'relative invitation URL',
        payload: {
          ...base,
          participants: base.participants.map((participant, index) =>
            index === 1 ? { ...participant, inviteUrl: '/i/one-time-token' } : participant,
          ),
        },
      },
    ];

    for (const variant of variants) {
      const fetcher = makeFetcher(() => makeJsonResponse(variant.payload, 201), []);
      const result = await completeWizardGroup(state, { fetcher });
      expect(result, variant.name).toMatchObject({
        ok: false,
        status: 201,
        code: 'INVALID_RESPONSE',
      });
    }

    const nonFiniteBody = JSON.stringify(base).replace(
      '"budgetMinor":200000',
      '"budgetMinor":1e309',
    );
    const nonFiniteFetcher = makeFetcher(
      () =>
        new Response(nonFiniteBody, {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        }),
      [],
    );
    const nonFinite = await completeWizardGroup(state, { fetcher: nonFiniteFetcher });
    expect(nonFinite).toMatchObject({ ok: false, status: 201, code: 'INVALID_RESPONSE' });
  });

  it('maps completion feasibility, auth, validation, server, network, and malformed outcomes without retrying', async () => {
    const state = completeDraftThroughStepSeven();

    const feasibilityRequests: CapturedRequest[] = [];
    const infeasible = await completeWizardGroup(state, {
      fetcher: makeFetcher(
        () =>
          makeJsonResponse(
            {
              feasible: false,
              reason: 'These exclusions make a fair draw impossible.',
              code: 'INFEASIBLE',
              bottleneck: { giverIds: ['participant-1'], allowedReceiverIds: [] },
            },
            422,
          ),
        feasibilityRequests,
      ),
    });
    expect(infeasible).toEqual({
      ok: false,
      status: 422,
      code: 'INFEASIBLE',
      message: 'These exclusions make a fair draw impossible.',
      feasible: false,
      reason: 'These exclusions make a fair draw impossible.',
      bottleneck: { giverIds: ['participant-1'], allowedReceiverIds: [] },
    });
    expect(feasibilityRequests).toHaveLength(1);

    const validationRequests: CapturedRequest[] = [];
    const validationFailure = await completeWizardGroup(state, {
      fetcher: makeFetcher(
        () =>
          makeJsonResponse(
            {
              error: {
                code: 'VALIDATION_ERROR',
                message: 'Please correct the celebration details and try again.',
                fieldErrors: { participants: ['Add at least 3 named participants.'] },
              },
            },
            400,
          ),
        validationRequests,
      ),
    });
    expect(validationFailure).toMatchObject({
      ok: false,
      status: 400,
      code: 'VALIDATION_ERROR',
      message: 'Please correct the celebration details and try again.',
      fieldErrors: { participants: ['Add at least 3 named participants.'] },
    });
    expect(validationRequests).toHaveLength(1);

    const authRequests: CapturedRequest[] = [];
    const unauthorized = await completeWizardGroup(state, {
      fetcher: makeFetcher(
        () =>
          makeJsonResponse(
            { error: { code: 'UNAUTHENTICATED', message: 'Sign in is required.' } },
            401,
          ),
        authRequests,
      ),
    });
    expect(unauthorized).toMatchObject({
      ok: false,
      status: 401,
      code: 'UNAUTHENTICATED',
      message: 'Sign in is required.',
    });
    expect(authRequests).toHaveLength(1);

    const serverRequests: CapturedRequest[] = [];
    const serverFailure = await completeWizardGroup(state, {
      fetcher: makeFetcher(
        () => new Response('database secret detail', { status: 500 }),
        serverRequests,
      ),
    });
    expect(serverFailure).toMatchObject({ ok: false, status: 500, code: 'REQUEST_FAILED' });
    if (!serverFailure.ok) {
      expect(serverFailure.message).toContain('temporarily unavailable');
      expect(serverFailure.message).not.toContain('database secret detail');
    }
    expect(serverRequests).toHaveLength(1);

    let networkCalls = 0;
    const networkFetcher = (async () => {
      networkCalls += 1;
      throw new TypeError('offline');
    }) as typeof fetch;
    const networkFailure = await completeWizardGroup(state, { fetcher: networkFetcher });
    expect(networkFailure).toMatchObject({ ok: false, status: 0, code: 'NETWORK_ERROR' });
    expect(networkCalls).toBe(1);

    const malformedRequests: CapturedRequest[] = [];
    const malformed = await completeWizardGroup(state, {
      fetcher: makeFetcher(
        () =>
          makeJsonResponse(
            {
              group: { id: 'f4b0b2c8-1d2f-4e1b-9a8b-0b5a7c3d2e11' },
              participants: [{ clientId: 'organiser' }],
              participantCount: 1,
            },
            201,
          ),
        malformedRequests,
      ),
    });
    expect(malformed).toMatchObject({ ok: false, status: 201, code: 'INVALID_RESPONSE' });
    expect(malformedRequests).toHaveLength(1);

    const partiallyMalformedRequests: CapturedRequest[] = [];
    const partiallyMalformed = await completeWizardGroup(state, {
      fetcher: makeFetcher(
        () =>
          makeJsonResponse(
            {
              group: {
                id: 'f4b0b2c8-1d2f-4e1b-9a8b-0b5a7c3d2e11',
                title: 'Winter Team Exchange',
              },
              participants: [],
              participantCount: 0,
            },
            201,
          ),
        partiallyMalformedRequests,
      ),
    });
    expect(partiallyMalformed).toMatchObject({
      ok: false,
      status: 201,
      code: 'INVALID_RESPONSE',
    });
    expect(partiallyMalformedRequests).toHaveLength(1);
  });

  it('maps cooldown, rate-limit, validation, and network failures into typed results', async () => {
    const cooldownFetcher = makeFetcher(
      () =>
        makeJsonResponse(
          {
            error: {
              code: 'OTP_COOLDOWN',
              message: 'Please wait 42 seconds before requesting another code.',
            },
            retryAfterSeconds: 42,
          },
          409,
          { 'Retry-After': '42' },
        ),
      [],
    );
    const cooldown = await requestWizardOtp('organiser@example.com', {
      fetcher: cooldownFetcher,
    });
    expect(cooldown).toMatchObject({
      ok: false,
      status: 409,
      code: 'OTP_COOLDOWN',
      retryAfterSeconds: 42,
    });

    const headerOnlyFetcher = makeFetcher(
      () =>
        makeJsonResponse(
          {
            error: {
              code: 'RATE_LIMITED',
              message: 'Too many verification attempts. Please wait and try again.',
            },
          },
          429,
          { 'Retry-After': '30' },
        ),
      [],
    );
    const rateLimited = await verifyWizardOtp('organiser@example.com', '123456', {
      fetcher: headerOnlyFetcher,
    });
    expect(rateLimited).toMatchObject({
      ok: false,
      status: 429,
      code: 'RATE_LIMITED',
      retryAfterSeconds: 30,
    });

    const validationFetcher = makeFetcher(
      () =>
        makeJsonResponse(
          {
            error: {
              code: 'VALIDATION_ERROR',
              message: 'Please correct the group details and try again.',
              fieldErrors: { title: ['Title is too long.'] },
            },
          },
          400,
        ),
      [],
    );
    const validationFailure = await createWizardGroupMetadata(completeDraftThroughStepSeven(), {
      fetcher: validationFetcher,
    });
    expect(validationFailure).toMatchObject({
      ok: false,
      status: 400,
      code: 'VALIDATION_ERROR',
      message: 'Please correct the group details and try again.',
      fieldErrors: { title: ['Title is too long.'] },
    });

    const networkFetcher = (async () => {
      throw new TypeError('offline');
    }) as typeof fetch;
    const network = await requestWizardOtp('organiser@example.com', { fetcher: networkFetcher });
    expect(network).toMatchObject({ ok: false, status: 0, code: 'NETWORK_ERROR' });

    const emptyServerFetcher = makeFetcher(() => new Response('not json', { status: 500 }), []);
    const serverError = await requestWizardOtp('organiser@example.com', {
      fetcher: emptyServerFetcher,
    });
    expect(serverError.ok).toBe(false);
    if (!serverError.ok) {
      expect(serverError.status).toBe(500);
      expect(serverError.code).toBe('REQUEST_FAILED');
      expect(serverError.message).toContain('temporarily unavailable');
    }

    const malformedSuccessFetcher = makeFetcher(
      () => makeJsonResponse({ status: 'sent', cooldownSeconds: 'sixty' }),
      [],
    );
    const malformed = await requestWizardOtp('organiser@example.com', {
      fetcher: malformedSuccessFetcher,
    });
    expect(malformed).toMatchObject({ ok: false, status: 200, code: 'INVALID_RESPONSE' });

    const malformedGroupFetcher = makeFetcher(
      () => makeJsonResponse({ group: { id: 42 }, participantCount: 'zero' }),
      [],
    );
    const malformedGroup = await createWizardGroupMetadata(completeDraftThroughStepSeven(), {
      fetcher: malformedGroupFetcher,
    });
    expect(malformedGroup).toMatchObject({ ok: false, status: 200, code: 'INVALID_RESPONSE' });
  });
});
