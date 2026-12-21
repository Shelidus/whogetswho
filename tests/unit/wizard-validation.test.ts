import { describe, expect, it } from 'vitest';
import {
  GLOBAL_BUDGET_TIERS_MINOR,
  INITIAL_VISIBLE_EVENT_COUNT,
  WIZARD_EVENTS,
  findEventPreset,
  formatInrMinor,
  formatIsoDateLong,
  getDefaultGroupName,
  getDefaultInvitationMessage,
  getEventDates,
  getMaxBudgetForOccasion,
  getSuggestedBudgets,
  isRealIsoDate,
  minorToRupeesInput,
  parseRupeesToMinor,
} from '@/lib/wizard/catalog';
import {
  addParticipantSlotBatch,
  applyWizardPatch,
  convertExclusionDirection,
  findDuplicateParticipantNames,
  getActiveDrawers,
  getExcludedTargets,
  getNamedParticipants,
  getOrganiser,
  normalizeWizardDraft,
  prepareDraftForStep,
  setGiverExclusions,
  upsertOrganiser,
} from '@/lib/wizard/model';
import { buildWizardReview, selectEventOccasion, selectGroupName } from '@/lib/wizard/review';
import {
  createInitialWizardState,
  type WizardParticipant,
  type WizardState,
} from '@/lib/wizard/state';
import {
  canReachWizardStep,
  firstIncompleteWizardStep,
  getFieldErrorsForDisplay,
  getSafeWizardStep,
  getWizardStepCompletion,
  isWizardStepValid,
  validateWizardStep,
} from '@/lib/wizard/validation';

function participant(
  id: string,
  name: string,
  options: Partial<WizardParticipant> = {},
): WizardParticipant {
  return {
    id,
    name,
    email: null,
    participatesInDraw: true,
    isOrganiser: false,
    ...options,
  };
}

function organiser(name = 'Alex', participatesInDraw = true): WizardParticipant {
  return participant('organiser', name, { isOrganiser: true, participatesInDraw });
}

function makeState(overrides: Partial<WizardState> = {}): WizardState {
  return { ...createInitialWizardState(), ...overrides };
}

function validState(): WizardState {
  return makeState({
    participants: [organiser(), participant('p2', 'Sam'), participant('p3', 'Jordan')],
    groupName: 'Secret Santa 2026',
    occasion: 'Secret Santa',
    eventDate: '2026-12-25',
    budgetMinor: 200_000,
    invitationMessage: '✨ You’re invited to our Secret Santa!',
    organiserEmail: 'organiser@example.com',
  });
}

function fourDrawerState(overrides: Partial<WizardState> = {}): WizardState {
  return makeState({
    participants: [
      organiser(),
      participant('p2', 'Sam'),
      participant('p3', 'Jordan'),
      participant('p4', 'Taylor'),
    ],
    ...overrides,
  });
}

describe('wizard catalog and formatting', () => {
  it('matches the researched 11-event catalogue and initial visibility', () => {
    expect(WIZARD_EVENTS).toHaveLength(11);
    expect(WIZARD_EVENTS.filter((event) => event.initiallyVisible)).toHaveLength(
      INITIAL_VISIBLE_EVENT_COUNT,
    );
    expect(WIZARD_EVENTS[0]?.name).toBe('Secret Santa');
    expect(WIZARD_EVENTS[0]?.year).toBe(2026);
    expect(findEventPreset('Other')?.name).toBe('Other');
    expect(findEventPreset('Unknown event')).toBeNull();
    expect(getDefaultGroupName(findEventPreset('Secret Santa')!)).toBe('Secret Santa 2026');
    expect(getDefaultGroupName(findEventPreset('Other')!)).toBe('');
  });

  it('provides researched event dates, budgets, limits, and global tiers', () => {
    expect(getEventDates('Secret Santa').map((date) => date.value)).toEqual([
      '2026-12-23',
      '2026-12-24',
      '2026-12-25',
    ]);
    expect(getEventDates("Valentine's Day").map((date) => date.value)).toEqual([
      '2026-12-20',
      '2027-02-14',
    ]);
    expect(getSuggestedBudgets('Christmas')).toEqual([100_000, 50_000, 30_000, 20_000, 10_000]);
    expect(getSuggestedBudgets("Valentine's Day")).toEqual([50_000, 20_000]);
    expect(getSuggestedBudgets('Unknown')).toEqual(GLOBAL_BUDGET_TIERS_MINOR);
    expect(GLOBAL_BUDGET_TIERS_MINOR).toHaveLength(19);
    expect(GLOBAL_BUDGET_TIERS_MINOR[0]).toBe(25_000);
    expect(GLOBAL_BUDGET_TIERS_MINOR.at(-1)).toBe(5_000_000);
    expect(getMaxBudgetForOccasion('Secret Santa')).toBe(5_000_000);
  });

  it('formats Indian rupees, ISO dates, and parses custom rupee inputs', () => {
    expect(formatInrMinor(200_000)).toBe('₹2,000');
    expect(formatInrMinor(5_000_000)).toBe('₹50,000');
    expect(formatInrMinor(1_234_567)).toBe('₹12,345.67');
    expect(formatInrMinor(0)).toBe('₹0');
    expect(formatIsoDateLong('2026-12-25')).toBe('Friday, 25 December 2026');
    expect(formatIsoDateLong('2027-01-01')).toBe('Friday, 01 January 2027');
    expect(isRealIsoDate('2026-12-25')).toBe(true);
    expect(isRealIsoDate('2026-02-30')).toBe(false);
    expect(isRealIsoDate('25-12-2026')).toBe(false);

    expect(parseRupeesToMinor('1500')).toBe(150_000);
    expect(parseRupeesToMinor('1500.5')).toBe(150_050);
    expect(parseRupeesToMinor('1500.55')).toBe(150_055);
    for (const invalid of ['', ' ', 'abc', '1.234', '-5', '1,500', '.5']) {
      expect(parseRupeesToMinor(invalid)).toBeNull();
    }
    expect(minorToRupeesInput(150_000)).toBe('1500');
    expect(minorToRupeesInput(150_050)).toBe('1500.50');
  });

  it('builds the default invitation message from the current subject', () => {
    expect(getDefaultInvitationMessage('Secret Santa 2026')).toBe(
      "✨ You've been invited to make a wish list and draw a name for Secret Santa 2026!",
    );
    expect(getDefaultInvitationMessage('   ')).toContain('your celebration');
  });
});

describe('wizard draft model helpers', () => {
  it('creates and updates a single organiser participant', () => {
    const created = upsertOrganiser([], 'Alex', true);
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({
      id: 'organiser',
      name: 'Alex',
      isOrganiser: true,
      participatesInDraw: true,
    });

    const updated = upsertOrganiser(created, 'Alexandra', false);
    expect(updated).toHaveLength(1);
    expect(updated[0]?.id).toBe('organiser');
    expect(updated[0]?.name).toBe('Alexandra');
    expect(updated[0]?.participatesInDraw).toBe(false);
  });

  it('prepares two blank participant slots on step 2 and adds batches of three', () => {
    const withOrganiser = applyWizardPatch(createInitialWizardState(), {
      participants: upsertOrganiser([], 'Alex', true),
    });
    const prepared = prepareDraftForStep(withOrganiser, 1);
    expect(prepared.participants).toHaveLength(3);
    expect(getNamedParticipants(prepared)).toHaveLength(1);
    expect(prepareDraftForStep(prepared, 1)).toBe(prepared);
    expect(prepareDraftForStep(withOrganiser, 2)).toBe(withOrganiser);

    const added = addParticipantSlotBatch(prepared);
    expect(added.participants).toHaveLength(6);
    expect(new Set(added.participants.map((entry) => entry.id)).size).toBe(6);

    const almostFull = makeState({
      participants: Array.from({ length: 499 }, (_, index) =>
        participant(`p${index + 1}`, `Person ${index + 1}`),
      ),
    });
    expect(addParticipantSlotBatch(almostFull).participants).toHaveLength(500);
    const full = addParticipantSlotBatch(almostFull);
    expect(addParticipantSlotBatch(full)).toBe(full);
  });

  it('filters blank slots from named and active drawers', () => {
    const state = makeState({
      participants: [
        organiser('Alex', false),
        participant('p2', 'Sam', { participatesInDraw: true }),
        participant('p3', '   ', { participatesInDraw: true }),
        participant('p4', 'Jo', { participatesInDraw: false }),
      ],
    });
    expect(getNamedParticipants(state).map((entry) => entry.name)).toEqual(['Alex', 'Sam', 'Jo']);
    expect(getActiveDrawers(state).map((entry) => entry.name)).toEqual(['Sam']);
    expect(getOrganiser(state)?.name).toBe('Alex');
    expect(findDuplicateParticipantNames(state.participants)).toEqual([]);
  });

  it('finds duplicate names case-insensitively', () => {
    expect(
      findDuplicateParticipantNames([
        organiser('Alex'),
        participant('p2', 'sam'),
        participant('p3', 'Sam'),
        participant('p4', '   '),
      ]),
    ).toEqual(['sam']);
  });

  it('manages mutual and one-way exclusions without self rules', () => {
    let rules = setGiverExclusions([], 'p1', ['p2', 'p1'], 'mutual');
    expect(rules).toEqual([{ giverId: 'p1', excludedId: 'p2', direction: 'mutual' }]);
    expect(getExcludedTargets(rules, 'p1')).toEqual(['p2']);
    expect(getExcludedTargets(rules, 'p2')).toEqual(['p1']);

    rules = setGiverExclusions(rules, 'p2', ['p1', 'p3'], 'mutual');
    expect(getExcludedTargets(rules, 'p1')).toEqual(['p2']);
    expect(getExcludedTargets(rules, 'p2')).toEqual(['p1', 'p3']);
    expect(getExcludedTargets(rules, 'p3')).toEqual(['p2']);

    const convertedOneWay = convertExclusionDirection(rules, 'one_way');
    expect(convertedOneWay).toHaveLength(4);
    expect(convertedOneWay.every((rule) => rule.direction === 'one_way')).toBe(true);
    expect(getExcludedTargets(convertedOneWay, 'p1')).toEqual(['p2']);
    expect(getExcludedTargets(convertedOneWay, 'p2')).toEqual(['p1', 'p3']);

    const oneWayRules = setGiverExclusions([], 'p1', ['p2'], 'one_way');
    expect(getExcludedTargets(oneWayRules, 'p1')).toEqual(['p2']);
    expect(getExcludedTargets(oneWayRules, 'p2')).toEqual([]);
    const mutualAgain = convertExclusionDirection(oneWayRules, 'mutual');
    expect(mutualAgain).toEqual([{ giverId: 'p1', excludedId: 'p2', direction: 'mutual' }]);
  });

  it('normalizes exclusions when participants or mode change', () => {
    const full = fourDrawerState({
      exclusionMode: 'manual',
      exclusions: [
        { giverId: 'organiser', excludedId: 'p2', direction: 'mutual' },
        { giverId: 'p3', excludedId: 'missing', direction: 'mutual' },
      ],
    });
    const normalized = normalizeWizardDraft(full);
    expect(normalized.exclusions).toEqual([
      { giverId: 'organiser', excludedId: 'p2', direction: 'mutual' },
    ]);
    expect(normalized.exclusionMode).toBe('manual');

    const clearedByMode = normalizeWizardDraft({ ...full, exclusionMode: 'none' });
    expect(clearedByMode.exclusions).toEqual([]);
    expect(clearedByMode.exclusionMode).toBe('none');

    const small = makeState({
      participants: [organiser(), participant('p2', 'Sam'), participant('p3', 'Jo')],
      exclusionMode: 'manual',
      exclusions: [{ giverId: 'organiser', excludedId: 'p2', direction: 'mutual' }],
    });
    const normalizedSmall = normalizeWizardDraft(small);
    expect(normalizedSmall.exclusions).toEqual([]);
    expect(normalizedSmall.exclusionMode).toBe('none');

    const clearedParticipant = applyWizardPatch(full, {
      participants: full.participants.filter((entry) => entry.id !== 'p2'),
    });
    expect(clearedParticipant.exclusions).toEqual([]);
  });

  it('infers exclusion direction from stored rules when possible', () => {
    const oneWay = normalizeWizardDraft(
      fourDrawerState({
        exclusionMode: 'manual',
        exclusions: [{ giverId: 'p2', excludedId: 'p3', direction: 'one_way' }],
      }),
    );
    expect(oneWay.exclusionDirection).toBe('one_way');
    const mutual = normalizeWizardDraft(
      fourDrawerState({
        exclusionMode: 'manual',
        exclusions: [{ giverId: 'p2', excludedId: 'p3', direction: 'mutual' }],
      }),
    );
    expect(mutual.exclusionDirection).toBe('mutual');
  });
});

describe('per-step validation', () => {
  it('validates organiser name and rejects email-like or blank values', () => {
    expect(validateWizardStep(makeState(), 0).errors.organiserName).toBe('Enter your name.');
    expect(
      validateWizardStep(makeState({ participants: [organiser('   ')] }), 0).errors.organiserName,
    ).toBe('Enter your name.');
    expect(
      validateWizardStep(makeState({ participants: [organiser('alex@example.com')] }), 0).errors
        .organiserName,
    ).toBe('Enter a name. You add the email address later.');
    expect(validateWizardStep(makeState({ participants: [organiser('Alex')] }), 0)).toEqual({
      valid: true,
      errors: {},
    });
  });

  it('validates participants, duplicates, email-like names, and minimum drawers', () => {
    expect(validateWizardStep(makeState(), 1).errors.participants).toBe(
      'Add your name before adding people.',
    );
    expect(
      validateWizardStep(makeState({ participants: [organiser()] }), 1).errors.participants,
    ).toBe('Add at least 3 people to draw names.');
    expect(validateWizardStep(validState(), 1).valid).toBe(true);

    const blankSlots = makeState({
      participants: [
        organiser(),
        participant('p2', 'Sam'),
        participant('p3', ''),
        participant('p4', '   '),
      ],
    });
    expect(validateWizardStep(blankSlots, 1).valid).toBe(false);

    const duplicate = makeState({
      participants: [organiser('Alex'), participant('p2', 'sam'), participant('p3', 'SAM')],
    });
    const duplicateErrors = validateWizardStep(duplicate, 1).errors;
    expect(duplicateErrors['participant.p2']).toBe('sam has already been added.');
    expect(duplicateErrors['participant.p3']).toBe('SAM has already been added.');

    const emailLike = makeState({
      participants: [
        organiser(),
        participant('p2', 'Sam'),
        participant('p3', 'jordan@example.com'),
      ],
    });
    expect(validateWizardStep(emailLike, 1).errors['participant.p3']).toBe(
      'Enter a name. You add the email address later.',
    );

    const longName = makeState({
      participants: [organiser(), participant('p2', 'Sam'), participant('p3', 'A'.repeat(33))],
    });
    expect(validateWizardStep(longName, 1).errors['participant.p3']).toContain('32 characters');

    const organiserOptedOut = makeState({
      participants: [organiser('Alex', false), participant('p2', 'Sam'), participant('p3', 'Jo')],
    });
    expect(validateWizardStep(organiserOptedOut, 1).errors.participants).toBe(
      'Add at least 3 people to draw names.',
    );
    const organiserOutWithThree = makeState({
      participants: [
        organiser('Alex', false),
        participant('p2', 'Sam'),
        participant('p3', 'Jo'),
        participant('p4', 'Taylor'),
      ],
    });
    expect(validateWizardStep(organiserOutWithThree, 1).valid).toBe(true);
  });

  it('validates exclusions only when four or more active drawers use manual mode', () => {
    expect(validateWizardStep(validState(), 2).valid).toBe(true);
    const tooSmallManual = makeState({
      participants: [organiser(), participant('p2', 'Sam'), participant('p3', 'Jo')],
      exclusionMode: 'manual',
      exclusions: [{ giverId: 'organiser', excludedId: 'p2', direction: 'mutual' }],
    });
    expect(validateWizardStep(tooSmallManual, 2).valid).toBe(true);

    const feasible = fourDrawerState({
      exclusionMode: 'manual',
      exclusions: [{ giverId: 'organiser', excludedId: 'p2', direction: 'mutual' }],
    });
    expect(validateWizardStep(feasible, 2).valid).toBe(true);

    const infeasible = fourDrawerState({
      exclusionMode: 'manual',
      exclusions: [
        { giverId: 'organiser', excludedId: 'p2', direction: 'one_way' },
        { giverId: 'organiser', excludedId: 'p3', direction: 'one_way' },
        { giverId: 'organiser', excludedId: 'p4', direction: 'one_way' },
      ],
    });
    const infeasibleResult = validateWizardStep(infeasible, 2);
    expect(infeasibleResult.valid).toBe(false);
    expect(infeasibleResult.errors.exclusions).toContain('fair draw impossible');

    const invalidReference = fourDrawerState({
      exclusionMode: 'manual',
      exclusions: [{ giverId: 'ghost', excludedId: 'p2', direction: 'one_way' }],
    });
    expect(validateWizardStep(invalidReference, 2).errors.exclusions).toContain(
      'not drawing a name',
    );

    const duplicate = fourDrawerState({
      exclusionMode: 'manual',
      exclusions: [
        { giverId: 'organiser', excludedId: 'p2', direction: 'mutual' },
        { giverId: 'organiser', excludedId: 'p2', direction: 'mutual' },
      ],
    });
    expect(validateWizardStep(duplicate, 2).errors.exclusions).toContain('Duplicate');

    expect(validateWizardStep(fourDrawerState({ exclusionMode: 'none' }), 2).valid).toBe(true);
  });

  it('validates event occasion and celebration name rules', () => {
    expect(validateWizardStep(makeState(), 3).errors.occasion).toBe(
      'Choose an occasion for your celebration.',
    );
    expect(validateWizardStep(makeState({ occasion: 'Unknown' }), 3).errors.occasion).toBe(
      'Choose an occasion for your celebration.',
    );
    expect(
      validateWizardStep(makeState({ occasion: 'Secret Santa', groupName: '' }), 3).errors
        .groupName,
    ).toBe('Enter a celebration name');

    const sameAsOrganiser = makeState({
      participants: [organiser('Alex')],
      occasion: 'Secret Santa',
      groupName: ' alex ',
    });
    expect(validateWizardStep(sameAsOrganiser, 3).errors.groupName).toBe(
      'Enter a celebration name',
    );

    const emailName = makeState({
      participants: [organiser('Alex')],
      occasion: 'Secret Santa',
      groupName: 'team@example.com',
    });
    expect(validateWizardStep(emailName, 3).errors.groupName).toBe(
      'team@example.com is not a valid group name.',
    );

    const validOther = makeState({
      participants: [organiser('Alex')],
      occasion: 'Other',
      groupName: 'Diwali at the office',
    });
    expect(validateWizardStep(validOther, 3).valid).toBe(true);
  });

  it('validates date, budget, message, email, and six-digit OTP fields', () => {
    expect(validateWizardStep(makeState(), 4).errors.eventDate).toBe('Choose a date.');
    expect(validateWizardStep(makeState({ eventDate: '2026-02-30' }), 4).errors.eventDate).toBe(
      'Choose a date.',
    );
    expect(validateWizardStep(makeState({ eventDate: '2026-12-25' }), 4).valid).toBe(true);

    expect(validateWizardStep(makeState(), 5).errors.budget).toBe('Enter a valid gift amount.');
    expect(validateWizardStep(makeState({ budgetMinor: -1 }), 5).errors.budget).toBe(
      'Enter a valid gift amount.',
    );
    expect(validateWizardStep(makeState({ budgetMinor: 5_000_001 }), 5).errors.budget).toContain(
      '₹50,000',
    );
    expect(validateWizardStep(makeState({ budgetMinor: 5_000_000 }), 5).valid).toBe(true);
    expect(validateWizardStep(makeState({ budgetMinor: 150_050 }), 5).valid).toBe(true);

    expect(validateWizardStep(makeState(), 6).errors.message).toBe('Write a message.');
    expect(validateWizardStep(makeState({ invitationMessage: '   ' }), 6).errors.message).toBe(
      'Write a message.',
    );
    expect(
      validateWizardStep(makeState({ invitationMessage: 'a'.repeat(2049) }), 6).errors.message,
    ).toContain('2,048 characters');
    expect(validateWizardStep(makeState({ invitationMessage: 'Hello!' }), 6).valid).toBe(true);

    expect(validateWizardStep(makeState(), 7).errors.organiserEmail).toBe(
      'Enter an email address.',
    );
    expect(
      validateWizardStep(makeState({ organiserEmail: 'a@@example.com' }), 7).errors.organiserEmail,
    ).toBe('An email address can only contain one @.');
    expect(
      validateWizardStep(makeState({ organiserEmail: 'aexample.com' }), 7).errors.organiserEmail,
    ).toBe('The @ in the email address is missing.');
    expect(
      validateWizardStep(makeState({ organiserEmail: '@example.com' }), 7).errors.organiserEmail,
    ).toBe('The letters before the @ in the email address are missing.');
    expect(validateWizardStep(makeState({ organiserEmail: 'a@b' }), 7).errors.organiserEmail).toBe(
      'The email address is incorrect or can not be checked at the moment. Start again please.',
    );
    expect(
      validateWizardStep(makeState({ organiserEmail: `${'a'.repeat(65)}@example.com` }), 7).errors
        .organiserEmail,
    ).toBe(
      'The email address is incorrect or can not be checked at the moment. Start again please.',
    );
    expect(
      validateWizardStep(makeState({ organiserEmail: ' Organiser@Example.com ' }), 7).valid,
    ).toBe(true);

    expect(validateWizardStep(makeState(), 8).errors.otpCode).toBe(
      'Enter the 6-digit verification code.',
    );
    expect(validateWizardStep(makeState({ otpCode: '12345' }), 8).errors.otpCode).toBe(
      'Enter the 6-digit verification code.',
    );
    expect(validateWizardStep(makeState({ otpCode: '12345a' }), 8).errors.otpCode).toBe(
      'Enter the 6-digit verification code.',
    );
    expect(validateWizardStep(makeState({ otpCode: '123456' }), 8).valid).toBe(true);
  });
});

describe('step reachability, progress, and review', () => {
  it('gates forward/direct navigation on every prerequisite step', () => {
    const fresh = createInitialWizardState();
    expect(canReachWizardStep(fresh, 0)).toBe(true);
    expect(canReachWizardStep(fresh, 1)).toBe(false);
    expect(canReachWizardStep(fresh, 8)).toBe(false);
    expect(canReachWizardStep(fresh, 9)).toBe(false);
    expect(canReachWizardStep(fresh, 1.5)).toBe(false);
    expect(firstIncompleteWizardStep(fresh)).toBe(0);
    expect(getSafeWizardStep(fresh, 8)).toBe(0);

    const organiserOnly = makeState({ participants: [organiser()] });
    expect(isWizardStepValid(organiserOnly, 0)).toBe(true);
    expect(isWizardStepValid(organiserOnly, 1)).toBe(false);
    expect(canReachWizardStep(organiserOnly, 1)).toBe(true);
    expect(canReachWizardStep(organiserOnly, 2)).toBe(false);
    expect(getSafeWizardStep(organiserOnly, 8)).toBe(1);
    expect(firstIncompleteWizardStep(organiserOnly)).toBe(1);
  });

  it('re-clamps direct navigation when an earlier step becomes invalid', () => {
    const full = { ...validState(), otpCode: '123456' };
    expect(canReachWizardStep(full, 8)).toBe(true);
    expect(getSafeWizardStep(full, 8)).toBe(8);
    expect(getWizardStepCompletion(full)).toEqual([
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
    ]);

    const invalidEvent = { ...full, groupName: '' };
    expect(canReachWizardStep(invalidEvent, 8)).toBe(false);
    expect(getSafeWizardStep(invalidEvent, 8)).toBe(3);
    expect(firstIncompleteWizardStep(invalidEvent)).toBe(3);
    expect(getWizardStepCompletion(invalidEvent)[3]).toBe(false);

    const noOtp = validState();
    expect(getWizardStepCompletion(noOtp).slice(0, 8)).toEqual(Array(8).fill(true));
    expect(getWizardStepCompletion(noOtp)[8]).toBe(false);
  });

  it('only exposes field errors once display is enabled', () => {
    const result = validateWizardStep(makeState(), 0);
    expect(getFieldErrorsForDisplay(result, false)).toEqual({});
    expect(getFieldErrorsForDisplay(result, true)).toEqual(result.errors);
  });

  it('keeps the default invitation message in sync until the user edits it', () => {
    const base = makeState();
    const chosen = applyWizardPatch(base, selectEventOccasion(base, 'Secret Santa'));
    expect(chosen.groupName).toBe('Secret Santa 2026');
    expect(chosen.invitationMessage).toContain('Secret Santa 2026');

    const renamed = applyWizardPatch(chosen, selectGroupName(chosen, 'Team Party'));
    expect(renamed.invitationMessage).toContain('Team Party');

    const customMessage = 'Bring your best holiday cheer!';
    const custom = applyWizardPatch(renamed, { invitationMessage: customMessage });
    const changedEvent = applyWizardPatch(custom, selectEventOccasion(custom, 'Diwali'));
    expect(changedEvent.groupName).toBe('Diwali 2026');
    expect(changedEvent.invitationMessage).toBe(customMessage);

    const cleared = applyWizardPatch(custom, { invitationMessage: '' });
    const afterClear = applyWizardPatch(cleared, selectEventOccasion(cleared, 'Diwali'));
    expect(afterClear.invitationMessage).toContain('Diwali 2026');

    const other = applyWizardPatch(base, selectEventOccasion(base, 'Other'));
    expect(other.groupName).toBe('');
    expect(other.invitationMessage).toContain('your celebration');
  });

  it('builds a complete review summary including exclusions and organiser status', () => {
    const state = fourDrawerState({
      participants: [
        organiser('Alex', false),
        participant('p2', 'Sam'),
        participant('p3', 'Jordan'),
        participant('p4', 'Taylor'),
        participant('p5', 'Riley'),
      ],
      exclusionMode: 'manual',
      exclusions: [
        { giverId: 'p2', excludedId: 'p3', direction: 'mutual' },
        { giverId: 'p2', excludedId: 'p4', direction: 'mutual' },
        { giverId: 'p3', excludedId: 'p4', direction: 'one_way' },
      ],
      groupName: 'Winter Team Exchange',
      occasion: 'Christmas',
      eventDate: '2026-12-24',
      budgetMinor: 150_000,
      invitationMessage: 'Hello team!',
      organiserEmail: 'Organiser@Example.com',
    });
    const review = buildWizardReview(state);
    expect(review.organiser).toEqual({
      name: 'Alex',
      isDrawing: false,
      statusLabel: "Isn't drawing a name",
    });
    expect(review.activeDrawerCount).toBe(4);
    expect(review.participants).toHaveLength(5);
    expect(review.exclusions.modeLabel).toBe('Set exclusions');
    expect(review.exclusions.hasRules).toBe(true);
    expect(review.exclusions.entries).toEqual([
      { giverId: 'p2', giverName: 'Sam', direction: 'mutual', targetNames: ['Jordan', 'Taylor'] },
      { giverId: 'p3', giverName: 'Jordan', direction: 'one_way', targetNames: ['Taylor'] },
    ]);
    expect(review.event).toEqual({ occasion: 'Christmas', groupName: 'Winter Team Exchange' });
    expect(review.date.label).toBe('Thursday, 24 December 2026');
    expect(review.budget.label).toBe('₹1,500');
    expect(review.message).toBe('Hello team!');
    expect(review.email).toBe('organiser@example.com');

    const noExclusions = buildWizardReview(validState());
    expect(noExclusions.exclusions.modeLabel).toBe('Do not set exclusions');
    expect(noExclusions.exclusions.hasRules).toBe(false);
  });
});
