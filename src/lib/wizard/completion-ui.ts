import type { WizardDraftCleanupOutcome } from './persistence';
import type { WizardStepIndex } from './state';

const WIZARD_COMPLETION_STEP: WizardStepIndex = 8;

/**
 * Wizard interactions are locked both after completion and while the atomic
 * completion request is in flight, so the one-time success payload cannot be
 * hidden by moving to another step.
 */
export function areWizardNavigationControlsLocked(
  completed: boolean,
  completionInFlight: boolean,
): boolean {
  return completed || completionInFlight;
}

/** The success screen is always rendered at the final step after completion. */
export function resolveDisplayedWizardStep(
  currentStep: WizardStepIndex,
  completed: boolean,
): WizardStepIndex {
  return completed ? WIZARD_COMPLETION_STEP : currentStep;
}

export function getCompletionDraftIndicator(outcome: WizardDraftCleanupOutcome): string {
  switch (outcome) {
    case 'cleared':
      return 'Celebration created — draft cleared';
    case 'reset':
      return 'Celebration created — draft reset to blank';
    case 'blocked':
      return 'Celebration created — saved draft marked to prevent restoring';
    case 'failed':
      return 'Celebration created — draft could not be cleared';
  }
}

export function getCompletionDraftWarning(outcome: WizardDraftCleanupOutcome): string | null {
  switch (outcome) {
    case 'cleared':
      return null;
    case 'reset':
      return 'Your saved draft could not be removed from this browser, so it was reset to a blank draft to prevent it from being restored. Check your existing celebration before creating another.';
    case 'blocked':
      return 'Your saved draft could not be removed from this browser, but it has been marked so it will not be restored automatically. Check your existing celebration before creating another.';
    case 'failed':
      return 'Your saved draft could not be cleared from this browser. Do not reload and resubmit it; check whether the celebration was already created before trying again.';
  }
}

interface BeforeUnloadTarget {
  addEventListener(type: 'beforeunload', listener: (event: BeforeUnloadEvent) => void): void;
  removeEventListener(type: 'beforeunload', listener: (event: BeforeUnloadEvent) => void): void;
}

/**
 * Registers a browser leave warning while one-time invitation links are only
 * held in memory. Returns a cleanup function.
 */
export function addBeforeUnloadGuard(target: BeforeUnloadTarget, active: boolean): () => void {
  if (!active) return () => {};
  const handleBeforeUnload = (event: BeforeUnloadEvent) => {
    event.preventDefault();
    event.returnValue = '';
  };
  target.addEventListener('beforeunload', handleBeforeUnload);
  return () => target.removeEventListener('beforeunload', handleBeforeUnload);
}
