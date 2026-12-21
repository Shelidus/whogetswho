export const WIZARD_STEPS = [
  { id: 'organiser', title: 'Your name', shortTitle: 'You' },
  { id: 'participants', title: 'Participants', shortTitle: 'People' },
  { id: 'exclusions', title: 'Exclusions', shortTitle: 'Exclusions' },
  { id: 'event', title: 'Event and occasion', shortTitle: 'Event' },
  { id: 'event-date', title: 'Event date', shortTitle: 'Date' },
  { id: 'budget', title: 'Budget', shortTitle: 'Budget' },
  { id: 'message', title: 'Invitation message', shortTitle: 'Message' },
  { id: 'organiser-email', title: 'Organiser email', shortTitle: 'Email' },
  { id: 'otp', title: 'Email confirmation', shortTitle: 'Confirm' },
] as const;

export type WizardStepId = (typeof WIZARD_STEPS)[number]['id'];
export type WizardStepIndex = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
export type ExclusionDirection = 'mutual' | 'one_way';
export type ExclusionMode = 'none' | 'manual';

export interface WizardParticipant {
  id: string;
  name: string;
  email: string | null;
  participatesInDraw: boolean;
  isOrganiser: boolean;
}

export interface WizardExclusion {
  giverId: string;
  excludedId: string;
  direction: ExclusionDirection;
}

/**
 * Central client draft model. This models only fields already represented by
 * the research/domain schema; step forms and API submission are separate work.
 */
export interface WizardState {
  currentStep: WizardStepIndex;
  participants: WizardParticipant[];
  exclusions: WizardExclusion[];
  exclusionMode: ExclusionMode;
  exclusionDirection: ExclusionDirection;
  groupType: 'draw' | 'wishlist_only';
  groupName: string;
  occasion: string;
  eventDate: string | null;
  budgetMinor: number | null;
  currency: 'INR';
  invitationMessage: string;
  organiserEmail: string;
  otpCode: string;
}

export const WIZARD_STORAGE_KEY = 'secret-santa-wizard-draft-v1';

export type WizardAction =
  | { type: 'go-to-step'; step: number }
  | { type: 'next-step' }
  | { type: 'previous-step' }
  | { type: 'hydrate'; state: Partial<WizardState> }
  | { type: 'patch'; values: Partial<Omit<WizardState, 'currentStep'>> }
  | { type: 'reset' };

export function createInitialWizardState(): WizardState {
  return {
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
  };
}

export function isWizardStepIndex(value: unknown): value is WizardStepIndex {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 0 &&
    value < WIZARD_STEPS.length
  );
}

export function wizardReducer(state: WizardState, action: WizardAction): WizardState {
  switch (action.type) {
    case 'go-to-step':
      return isWizardStepIndex(action.step) ? { ...state, currentStep: action.step } : state;
    case 'next-step':
      return {
        ...state,
        currentStep: Math.min(state.currentStep + 1, WIZARD_STEPS.length - 1) as WizardStepIndex,
      };
    case 'previous-step':
      return { ...state, currentStep: Math.max(state.currentStep - 1, 0) as WizardStepIndex };
    case 'hydrate':
      return { ...state, ...action.state, currentStep: state.currentStep };
    case 'patch':
      return { ...state, ...action.values };
    case 'reset':
      return createInitialWizardState();
  }
}

export function serializeWizardState(state: WizardState): string {
  // One-time verification codes are ephemeral and must not be written to browser storage.
  return JSON.stringify({ ...state, otpCode: '' });
}

export function parseWizardState(serialized: string): Partial<WizardState> | null {
  try {
    const parsed: unknown = JSON.parse(serialized);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const value = parsed as Record<string, unknown>;
    const result: Partial<WizardState> = {};

    if (isWizardStepIndex(value.currentStep)) {
      result.currentStep = value.currentStep;
    }
    if (Array.isArray(value.participants)) {
      result.participants = value.participants.filter(isWizardParticipant);
    }
    if (Array.isArray(value.exclusions)) {
      result.exclusions = value.exclusions.filter(isWizardExclusion);
    }
    if (value.exclusionMode === 'none' || value.exclusionMode === 'manual') {
      result.exclusionMode = value.exclusionMode;
    }
    if (value.exclusionDirection === 'mutual' || value.exclusionDirection === 'one_way') {
      result.exclusionDirection = value.exclusionDirection;
    }
    if (value.groupType === 'draw' || value.groupType === 'wishlist_only') {
      result.groupType = value.groupType;
    }
    if (typeof value.groupName === 'string') result.groupName = value.groupName;
    if (typeof value.occasion === 'string') result.occasion = value.occasion;
    if (value.eventDate === null || typeof value.eventDate === 'string') {
      result.eventDate = value.eventDate;
    }
    if (
      value.budgetMinor === null ||
      (typeof value.budgetMinor === 'number' && Number.isInteger(value.budgetMinor))
    ) {
      result.budgetMinor = value.budgetMinor;
    }
    if (value.currency === 'INR') result.currency = 'INR';
    if (typeof value.invitationMessage === 'string')
      result.invitationMessage = value.invitationMessage;
    if (typeof value.organiserEmail === 'string') result.organiserEmail = value.organiserEmail;
    // One-time codes are ephemeral: never restore a previously stored value.
    if (typeof value.otpCode === 'string') result.otpCode = '';
    return result;
  } catch {
    return null;
  }
}

function isWizardParticipant(value: unknown): value is WizardParticipant {
  if (!value || typeof value !== 'object') return false;
  const participant = value as Record<string, unknown>;
  return (
    typeof participant.id === 'string' &&
    typeof participant.name === 'string' &&
    (typeof participant.email === 'string' || participant.email === null) &&
    typeof participant.participatesInDraw === 'boolean' &&
    typeof participant.isOrganiser === 'boolean'
  );
}

function isWizardExclusion(value: unknown): value is WizardExclusion {
  if (!value || typeof value !== 'object') return false;
  const exclusion = value as Record<string, unknown>;
  return (
    typeof exclusion.giverId === 'string' &&
    typeof exclusion.excludedId === 'string' &&
    (exclusion.direction === 'mutual' || exclusion.direction === 'one_way')
  );
}
