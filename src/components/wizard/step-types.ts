import type { WizardGroupCompletionSuccess } from '@/lib/wizard/api';
import type { WizardState, WizardStepIndex } from '@/lib/wizard/state';
import type { WizardFieldErrors } from '@/lib/wizard/validation';

export interface StepComponentProps {
  draft: WizardState;
  errors: WizardFieldErrors;
  showErrors: boolean;
  onPatch: (values: Partial<Omit<WizardState, 'currentStep'>>) => void;
}

export interface EditableStepComponentProps extends StepComponentProps {
  onEditStep: (step: WizardStepIndex) => void;
}

export interface WizardOtpUiState {
  requestStatus: 'idle' | 'sending' | 'sent' | 'error';
  codeRequested: boolean;
  requestMessage: string | null;
  cooldownSeconds: number;
  expiresInSeconds: number | null;
  verifyStatus: 'idle' | 'verifying' | 'verified' | 'error';
  verifyMessage: string | null;
  saveStatus: 'idle' | 'saving' | 'saved' | 'error';
  saveMessage: string | null;
}

export function createInitialWizardOtpUiState(): WizardOtpUiState {
  return {
    requestStatus: 'idle',
    codeRequested: false,
    requestMessage: null,
    cooldownSeconds: 0,
    expiresInSeconds: null,
    verifyStatus: 'idle',
    verifyMessage: null,
    saveStatus: 'idle',
    saveMessage: null,
  };
}

export interface ConfirmStepProps extends EditableStepComponentProps {
  otp: WizardOtpUiState;
  completion: WizardGroupCompletionSuccess | null;
  draftCleanupWarning: string | null;
  onRequestOtp: () => void;
  onVerifyOtp: () => void;
  onCreateGroup: () => void;
  onGoToEmail: () => void;
}
