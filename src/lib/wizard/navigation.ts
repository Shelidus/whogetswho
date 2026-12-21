import { isWizardStepIndex, type WizardState, type WizardStepIndex } from './state';

/**
 * Parse a raw `?step=` query value. Only whole numbers in the wizard range are
 * accepted; anything else returns null so callers can choose a fallback.
 */
export function parseStepParam(value: string | null | undefined): WizardStepIndex | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return isWizardStepIndex(parsed) ? parsed : null;
}

export function readStepFromSearch(search: string): WizardStepIndex | null {
  return parseStepParam(new URLSearchParams(search).get('step'));
}

/**
 * A valid explicit URL step wins. Otherwise resume the saved draft's step when
 * it is valid, and finally fall back to the first step.
 */
export function resolveInitialStep(
  search: string,
  saved: Partial<Pick<WizardState, 'currentStep'>> | null | undefined,
): WizardStepIndex {
  const urlStep = readStepFromSearch(search);
  if (urlStep !== null) return urlStep;
  if (saved && isWizardStepIndex(saved.currentStep)) return saved.currentStep;
  return 0;
}

/** Return an absolute URL string with the step query parameter updated in place. */
export function withStepParam(href: string, step: WizardStepIndex): string {
  const url = new URL(href);
  url.searchParams.set('step', String(step));
  return url.toString();
}
