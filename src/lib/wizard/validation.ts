import { z } from 'zod';
import { checkFeasibility } from '@/lib/matching';
import {
  GROUP_NAME_MAX_LENGTH,
  MAX_GROUP_SIZE,
  MIN_GROUP_SIZE,
  MIN_SIZE_FOR_EXCLUSIONS,
  PARTICIPANT_NAME_MAX_LENGTH,
  eventDateSchema as canonicalEventDateSchema,
  findDuplicateParticipantNames,
  getParticipantNameKey,
  groupBudgetSchema,
  groupNameSchema as canonicalGroupNameSchema,
  invitationMessageSchema as canonicalInvitationMessageSchema,
  occasionSchema as canonicalOccasionSchema,
  otpCodeSchema,
  participantNameSchema as canonicalParticipantNameSchema,
  validateExclusionRules,
} from '@/lib/validation/schemas';
import { formatInrMinor, getMaxBudgetForOccasion } from './catalog';
import { getActiveDrawers, getNamedParticipants, getOrganiser } from './model';
import type { WizardState, WizardStepIndex } from './state';

export const WIZARD_NAME_MAX_LENGTH = PARTICIPANT_NAME_MAX_LENGTH;
export const WIZARD_GROUP_NAME_MAX_LENGTH = GROUP_NAME_MAX_LENGTH;
export const EMAIL_LENGTH_MESSAGE =
  'The email address is incorrect or can not be checked at the moment. Start again please.';

export type WizardFieldErrors = Record<string, string>;

export interface WizardValidationResult {
  valid: boolean;
  errors: WizardFieldErrors;
}

export const organiserNameSchema = z
  .string()
  .trim()
  .min(1, 'Enter your name.')
  .max(WIZARD_NAME_MAX_LENGTH, `Name must be ${WIZARD_NAME_MAX_LENGTH} characters or fewer.`);

export const participantNameSchema = canonicalParticipantNameSchema;

export const groupNameSchema = canonicalGroupNameSchema;

export const eventOccasionSchema = canonicalOccasionSchema;

export const eventDateSchema = canonicalEventDateSchema;

export const budgetSchema = groupBudgetSchema;

export const invitationMessageSchema = canonicalInvitationMessageSchema;

/**
 * Client email validation follows the researched public-boundary rules and
 * error webtexts. A strict syntax guard is also applied so malformed input
 * (e.g. missing domain) is stopped before the stricter existing OTP API schema.
 */
export const wizardEmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .superRefine((value, ctx) => {
    const fail = (message: string) => {
      ctx.addIssue({ code: 'custom', message });
    };
    if (value.length === 0) {
      fail('Enter an email address.');
      return;
    }
    if (value.length > 320) {
      fail(EMAIL_LENGTH_MESSAGE);
      return;
    }
    const atCount = (value.match(/@/g) ?? []).length;
    if (atCount > 1) {
      fail('An email address can only contain one @.');
      return;
    }
    if (atCount === 0) {
      fail('The @ in the email address is missing.');
      return;
    }
    const local = value.split('@')[0] ?? '';
    if (local.length === 0) {
      fail('The letters before the @ in the email address are missing.');
      return;
    }
    if (local.length > 64) {
      fail(EMAIL_LENGTH_MESSAGE);
      return;
    }
    if (!z.email().safeParse(value).success) {
      fail(EMAIL_LENGTH_MESSAGE);
    }
  });

export const otpWizardSchema = otpCodeSchema;

export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

export function looksLikeEmail(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || !trimmed.includes('@')) return false;
  return z.email().safeParse(trimmed).success;
}

function result(errors: WizardFieldErrors): WizardValidationResult {
  return { valid: Object.keys(errors).length === 0, errors };
}

function firstIssue(schema: z.ZodType, value: unknown): string | null {
  const parsed = schema.safeParse(value);
  if (parsed.success) return null;
  return parsed.error.issues[0]?.message ?? 'Please check this value.';
}

function validateOrganiser(state: WizardState): WizardFieldErrors {
  const errors: WizardFieldErrors = {};
  const organiser = getOrganiser(state);
  if (!organiser) {
    errors.organiserName = 'Enter your name.';
    return errors;
  }
  const parsed = organiserNameSchema.safeParse(organiser.name);
  if (!parsed.success) {
    errors.organiserName = parsed.error.issues[0]?.message ?? 'Enter your name.';
    return errors;
  }
  if (looksLikeEmail(parsed.data)) {
    errors.organiserName = 'Enter a name. You add the email address later.';
  }
  return errors;
}

function validateParticipantsStep(state: WizardState): WizardFieldErrors {
  const errors: WizardFieldErrors = {};
  const organiser = getOrganiser(state);
  if (!organiser) {
    errors.participants = 'Add your name before adding people.';
    return errors;
  }

  const organizerErrors = validateOrganiser(state);
  if (organizerErrors.organiserName) {
    errors.organiserName = organizerErrors.organiserName;
    if (organiser) {
      errors[`participant.${organiser.id}`] = organizerErrors.organiserName;
    }
  }

  const namedParticipants = getNamedParticipants(state);
  for (const participant of namedParticipants) {
    const parsed = participantNameSchema.safeParse(participant.name);
    if (!parsed.success) {
      errors[`participant.${participant.id}`] = parsed.error.issues[0]?.message ?? 'Enter a name.';
      continue;
    }
    if (looksLikeEmail(parsed.data)) {
      errors[`participant.${participant.id}`] = 'Enter a name. You add the email address later.';
    }
  }

  const duplicateNameKeys = new Set(
    findDuplicateParticipantNames(namedParticipants.map((participant) => participant.name)).map(
      (name) => getParticipantNameKey(name),
    ),
  );
  for (const participant of namedParticipants) {
    const key = getParticipantNameKey(participant.name);
    if (duplicateNameKeys.has(key)) {
      errors[`participant.${participant.id}`] =
        `${participant.name.trim()} has already been added.`;
    }
  }

  if (namedParticipants.length > MAX_GROUP_SIZE) {
    errors.participants = `You can add up to ${MAX_GROUP_SIZE} people.`;
  }

  const drawers = getActiveDrawers(state);
  if (state.groupType === 'draw') {
    if (drawers.length < MIN_GROUP_SIZE) {
      errors.participants = `Add at least ${MIN_GROUP_SIZE} people to draw names.`;
    }
  } else if (namedParticipants.length < MIN_GROUP_SIZE) {
    errors.participants = `Add at least ${MIN_GROUP_SIZE} people.`;
  }

  return errors;
}

function validateExclusionsStep(state: WizardState): WizardFieldErrors {
  const errors: WizardFieldErrors = {};
  const drawers = getActiveDrawers(state);
  if (state.groupType !== 'draw' || drawers.length < MIN_SIZE_FOR_EXCLUSIONS) {
    return errors;
  }
  if (state.exclusionMode !== 'manual') return errors;
  if (state.exclusions.length === 0) return errors;

  const activeIds = new Set(drawers.map((participant) => participant.id));
  for (const rule of state.exclusions) {
    if (
      rule.giverId === rule.excludedId ||
      !activeIds.has(rule.giverId) ||
      !activeIds.has(rule.excludedId)
    ) {
      errors.exclusions =
        'Some exclusions refer to people who are not drawing a name. Review your exclusions.';
      return errors;
    }
  }

  const exclusionIssues = validateExclusionRules(state.exclusions);
  if (exclusionIssues.length > 0) {
    const hasDuplicateOrOverlap = exclusionIssues.some(
      (issue) => issue.code === 'DUPLICATE_RULE' || issue.code === 'OVERLAPPING_RULE',
    );
    errors.exclusions = hasDuplicateOrOverlap
      ? 'Duplicate exclusion rules were found. Review your exclusions.'
      : 'Some exclusion rules are invalid. Review your exclusions.';
    return errors;
  }

  const feasibility = checkFeasibility(
    {
      participantIds: drawers.map((participant) => participant.id),
      exclusions: state.exclusions,
    },
    { minGroupSize: MIN_GROUP_SIZE, minSizeForExclusions: MIN_SIZE_FOR_EXCLUSIONS },
  );
  if (!feasibility.feasible) {
    errors.exclusions =
      'These exclusions make a fair draw impossible. Remove at least one exclusion and try again.';
  }
  return errors;
}

function validateEventStep(state: WizardState): WizardFieldErrors {
  const errors: WizardFieldErrors = {};
  const occasionError = firstIssue(eventOccasionSchema, state.occasion);
  if (occasionError) errors.occasion = occasionError;

  const nameError = firstIssue(groupNameSchema, state.groupName);
  if (nameError) {
    errors.groupName = nameError;
  } else {
    const trimmed = state.groupName.trim();
    const organiser = getOrganiser(state);
    if (organiser && trimmed.toLocaleLowerCase() === organiser.name.trim().toLocaleLowerCase()) {
      errors.groupName = 'Enter a celebration name';
    } else if (looksLikeEmail(trimmed)) {
      errors.groupName = `${trimmed} is not a valid group name.`;
    }
  }
  return errors;
}

function validateEventDateStep(state: WizardState): WizardFieldErrors {
  const error = firstIssue(eventDateSchema, state.eventDate);
  return error ? { eventDate: error } : {};
}

function validateBudgetStep(state: WizardState): WizardFieldErrors {
  if (state.budgetMinor === null) return { budget: 'Enter a valid gift amount.' };
  const max = getMaxBudgetForOccasion(state.occasion);
  const budgetParsed = budgetSchema.safeParse(state.budgetMinor);
  if (!budgetParsed.success) {
    return { budget: budgetParsed.error.issues[0]?.message ?? 'Enter a valid gift amount.' };
  }
  if (budgetParsed.data > max) {
    return { budget: `Gift amount must be ${formatInrMinor(max)} or less.` };
  }
  return {};
}

function validateMessageStep(state: WizardState): WizardFieldErrors {
  const error = firstIssue(invitationMessageSchema, state.invitationMessage);
  return error ? { message: error } : {};
}

function validateEmailStep(state: WizardState): WizardFieldErrors {
  const error = firstIssue(wizardEmailSchema, state.organiserEmail);
  return error ? { organiserEmail: error } : {};
}

function validateOtpStep(state: WizardState): WizardFieldErrors {
  const error = firstIssue(otpWizardSchema, state.otpCode);
  return error ? { otpCode: error } : {};
}

export function validateWizardStep(
  state: WizardState,
  step: WizardStepIndex,
): WizardValidationResult {
  switch (step) {
    case 0:
      return result(validateOrganiser(state));
    case 1:
      return result(validateParticipantsStep(state));
    case 2:
      return result(validateExclusionsStep(state));
    case 3:
      return result(validateEventStep(state));
    case 4:
      return result(validateEventDateStep(state));
    case 5:
      return result(validateBudgetStep(state));
    case 6:
      return result(validateMessageStep(state));
    case 7:
      return result(validateEmailStep(state));
    case 8:
      return result(validateOtpStep(state));
  }
}

export function isWizardStepValid(state: WizardState, step: WizardStepIndex): boolean {
  return validateWizardStep(state, step).valid;
}

/**
 * A forward/direct step is reachable only after every prerequisite step is valid.
 * Revisiting earlier steps is always allowed.
 */
export function canReachWizardStep(state: WizardState, target: number): boolean {
  if (!Number.isInteger(target) || target < 0 || target > 8) return false;
  for (let step = 0; step < target; step += 1) {
    if (!isWizardStepValid(state, step as WizardStepIndex)) return false;
  }
  return true;
}

export function firstIncompleteWizardStep(state: WizardState): WizardStepIndex {
  for (let step = 0; step < 8; step += 1) {
    if (!isWizardStepValid(state, step as WizardStepIndex)) return step as WizardStepIndex;
  }
  return 8;
}

/** Clamp an explicit URL/history step to a safe, reachable step. */
export function getSafeWizardStep(state: WizardState, target: WizardStepIndex): WizardStepIndex {
  return canReachWizardStep(state, target) ? target : firstIncompleteWizardStep(state);
}

/** Returns which steps are complete, used for accurate navigation indicators. */
export function getWizardStepCompletion(state: WizardState): boolean[] {
  return Array.from({ length: 9 }, (_, index) =>
    isWizardStepValid(state, index as WizardStepIndex),
  );
}

export function getFieldErrorsForDisplay(
  validation: WizardValidationResult,
  showErrors: boolean,
): WizardFieldErrors {
  return showErrors ? validation.errors : {};
}
