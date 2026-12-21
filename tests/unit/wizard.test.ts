import { describe, expect, it } from 'vitest';
import {
  parseStepParam,
  readStepFromSearch,
  resolveInitialStep,
  withStepParam,
} from '@/lib/wizard/navigation';
import {
  createInitialWizardState,
  isWizardStepIndex,
  parseWizardState,
  serializeWizardState,
  WIZARD_STEPS,
  wizardReducer,
  type WizardState,
} from '@/lib/wizard/state';

function populatedState(): WizardState {
  return wizardReducer(createInitialWizardState(), {
    type: 'patch',
    values: {
      participants: [
        {
          id: 'p-1',
          name: 'Alex',
          email: 'alex@example.com',
          participatesInDraw: true,
          isOrganiser: true,
        },
      ],
      exclusions: [{ giverId: 'p-1', excludedId: 'p-2', direction: 'mutual' }],
      groupName: 'Winter Team Exchange',
      occasion: 'christmas',
      eventDate: '2026-12-24',
      budgetMinor: 150000,
      invitationMessage: 'Bring a little joy!',
      organiserEmail: 'organiser@example.com',
    },
  });
}

describe('wizard state', () => {
  it('starts on the first step with empty draft values', () => {
    expect(createInitialWizardState()).toEqual({
      currentStep: 0,
      participants: [],
      exclusions: [],
      exclusionMode: 'none',
      exclusionDirection: 'mutual',
      groupType: 'draw',
      groupName: '',
      occasion: '',
      eventDate: null,
      budgetMinor: null,
      currency: 'INR',
      invitationMessage: '',
      organiserEmail: '',
      otpCode: '',
    });
    expect(WIZARD_STEPS).toHaveLength(9);
    expect(new Set(WIZARD_STEPS.map((step) => step.id)).size).toBe(9);
  });

  it('recognises only valid integer step indexes', () => {
    expect(isWizardStepIndex(0)).toBe(true);
    expect(isWizardStepIndex(8)).toBe(true);
    for (const invalid of [-1, 9, 1.5, Number.NaN, '3', null, undefined]) {
      expect(isWizardStepIndex(invalid)).toBe(false);
    }
  });

  it('moves to a valid step while preserving draft values', () => {
    const state = populatedState();
    const moved = wizardReducer(state, { type: 'go-to-step', step: 5 });

    expect(moved.currentStep).toBe(5);
    expect(moved.participants).toEqual(state.participants);
    expect(moved.exclusions).toEqual(state.exclusions);
    expect(moved.groupName).toBe('Winter Team Exchange');
    expect(moved.occasion).toBe('christmas');
    expect(moved.eventDate).toBe('2026-12-24');
    expect(moved.budgetMinor).toBe(150000);
    expect(moved.invitationMessage).toBe('Bring a little joy!');
    expect(moved.organiserEmail).toBe('organiser@example.com');
  });

  it('ignores out-of-range and non-integer step targets', () => {
    const state = populatedState();
    expect(wizardReducer(state, { type: 'go-to-step', step: -1 })).toBe(state);
    expect(wizardReducer(state, { type: 'go-to-step', step: 9 })).toBe(state);
    expect(wizardReducer(state, { type: 'go-to-step', step: 2.5 })).toBe(state);
    expect(wizardReducer(state, { type: 'go-to-step', step: Number.NaN })).toBe(state);
  });

  it('clamps Back and Continue at the first and last steps', () => {
    const initial = populatedState();
    const atStart = wizardReducer(initial, { type: 'previous-step' });
    expect(atStart.currentStep).toBe(0);
    expect(atStart.groupName).toBe(initial.groupName);

    const next = wizardReducer(initial, { type: 'next-step' });
    expect(next.currentStep).toBe(1);
    expect(next.groupName).toBe(initial.groupName);

    const last = wizardReducer(initial, { type: 'go-to-step', step: 8 });
    const atEnd = wizardReducer(last, { type: 'next-step' });
    expect(atEnd.currentStep).toBe(8);
    expect(atEnd.groupName).toBe(last.groupName);

    const previous = wizardReducer(last, { type: 'previous-step' });
    expect(previous.currentStep).toBe(7);
    expect(previous.groupName).toBe(last.groupName);
  });

  it('patches draft values without changing the current step or other fields', () => {
    const onStepFour = wizardReducer(populatedState(), { type: 'go-to-step', step: 4 });
    const updated = wizardReducer(onStepFour, {
      type: 'patch',
      values: { groupName: 'Updated celebration', budgetMinor: 200000 },
    });

    expect(updated.currentStep).toBe(4);
    expect(updated.groupName).toBe('Updated celebration');
    expect(updated.budgetMinor).toBe(200000);
    expect(updated.occasion).toBe('christmas');
    expect(updated.participants).toEqual(onStepFour.participants);
  });

  it('hydrates restored values while keeping the active step', () => {
    const onStepThree = wizardReducer(createInitialWizardState(), {
      type: 'go-to-step',
      step: 3,
    });
    const hydrated = wizardReducer(onStepThree, {
      type: 'hydrate',
      state: { currentStep: 7, groupName: 'Restored', budgetMinor: 50000 },
    });

    expect(hydrated.currentStep).toBe(3);
    expect(hydrated.groupName).toBe('Restored');
    expect(hydrated.budgetMinor).toBe(50000);
  });

  it('resets back to a fresh initial state', () => {
    const state = wizardReducer(populatedState(), { type: 'go-to-step', step: 6 });
    expect(wizardReducer(state, { type: 'reset' })).toEqual(createInitialWizardState());
  });

  it('round-trips a populated draft through serialization', () => {
    const state = wizardReducer(populatedState(), { type: 'go-to-step', step: 6 });
    expect(parseWizardState(serializeWizardState(state))).toEqual(state);
  });

  it('does not persist ephemeral OTP codes in serialized drafts', () => {
    const state = wizardReducer(populatedState(), {
      type: 'patch',
      values: { otpCode: '123456' },
    });
    const serialized = serializeWizardState(state);
    expect(serialized).not.toContain('123456');
    expect(parseWizardState(serialized)?.otpCode).toBe('');

    const tampered = parseWizardState(
      JSON.stringify({ organiserEmail: 'organiser@example.com', otpCode: '654321' }),
    );
    expect(tampered).toEqual({ organiserEmail: 'organiser@example.com', otpCode: '' });
  });

  it('parses exclusion preference fields when valid and ignores invalid values', () => {
    const parsed = parseWizardState(
      JSON.stringify({
        exclusionMode: 'manual',
        exclusionDirection: 'one_way',
      }),
    );
    expect(parsed).toEqual({ exclusionMode: 'manual', exclusionDirection: 'one_way' });

    const invalid = parseWizardState(
      JSON.stringify({
        exclusionMode: 'automatic',
        exclusionDirection: 'sideways',
      }),
    );
    expect(invalid).toEqual({});
  });

  it('preserves draft values across multi-step navigation and reload', () => {
    let state = populatedState();
    state = wizardReducer(state, { type: 'next-step' });
    state = wizardReducer(state, { type: 'go-to-step', step: 7 });
    state = wizardReducer(state, { type: 'previous-step' });

    expect(state.currentStep).toBe(6);
    const restored = parseWizardState(serializeWizardState(state));
    expect(restored).toEqual(state);
  });

  it('rejects malformed serialized drafts', () => {
    expect(parseWizardState('not json')).toBeNull();
    expect(parseWizardState('[]')).toBeNull();
    expect(parseWizardState('null')).toBeNull();
    expect(parseWizardState('42')).toBeNull();
  });

  it('filters invalid stored fields and ignores unknown keys', () => {
    const parsed = parseWizardState(
      JSON.stringify({
        currentStep: 99,
        participants: [
          {
            id: 'ok',
            name: 'Sam',
            email: null,
            participatesInDraw: true,
            isOrganiser: false,
          },
          { id: 'bad', name: 42 },
        ],
        exclusions: [
          { giverId: 'a', excludedId: 'b', direction: 'one_way' },
          { giverId: 'a', excludedId: 'b', direction: 'sideways' },
        ],
        groupType: 'other',
        groupName: 123,
        occasion: 'diwali',
        eventDate: false,
        budgetMinor: 12.5,
        currency: 'USD',
        invitationMessage: null,
        organiserEmail: 'organiser@example.com',
        otpCode: 123456,
        unexpected: 'ignored',
      }),
    );

    expect(parsed).toEqual({
      participants: [
        {
          id: 'ok',
          name: 'Sam',
          email: null,
          participatesInDraw: true,
          isOrganiser: false,
        },
      ],
      exclusions: [{ giverId: 'a', excludedId: 'b', direction: 'one_way' }],
      occasion: 'diwali',
      organiserEmail: 'organiser@example.com',
    });
  });
});

describe('wizard navigation helpers', () => {
  it('parses only whole-number step query values within range', () => {
    expect(parseStepParam('0')).toBe(0);
    expect(parseStepParam('8')).toBe(8);
    expect(parseStepParam(' 03 ')).toBe(3);
    for (const invalid of [
      null,
      undefined,
      '',
      ' ',
      '-1',
      '9',
      '10',
      '1.5',
      'abc',
      '3abc',
      'NaN',
    ]) {
      expect(parseStepParam(invalid)).toBeNull();
    }
  });

  it('reads the step from a URL search string', () => {
    expect(readStepFromSearch('?step=4&from=email')).toBe(4);
    expect(readStepFromSearch('?from=email')).toBeNull();
    expect(readStepFromSearch('?step=99')).toBeNull();
    expect(readStepFromSearch('?step=')).toBeNull();
  });

  it('prefers a valid URL step, then the saved draft step, then step 0', () => {
    expect(resolveInitialStep('?step=2', { currentStep: 5 })).toBe(2);
    expect(resolveInitialStep('', { currentStep: 5 })).toBe(5);
    expect(resolveInitialStep('?step=bad', { currentStep: 5 })).toBe(5);
    const invalidSaved = { currentStep: 12 } as unknown as Partial<WizardState>;
    expect(resolveInitialStep('?step=99', invalidSaved)).toBe(0);
    expect(resolveInitialStep('', null)).toBe(0);
    expect(resolveInitialStep('', {})).toBe(0);
  });

  it('updates the step parameter without dropping other URL parts', () => {
    expect(withStepParam('https://example.com/create?source=home&step=1#start', 6)).toBe(
      'https://example.com/create?source=home&step=6#start',
    );
    expect(withStepParam('http://localhost:3000/create', 3)).toBe(
      'http://localhost:3000/create?step=3',
    );
  });
});
