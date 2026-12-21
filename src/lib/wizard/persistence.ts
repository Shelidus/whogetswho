import {
  parseWizardState,
  serializeWizardState,
  WIZARD_STORAGE_KEY,
  type WizardState,
} from './state';

export interface WizardStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** Loads and safely parses a saved local draft. Storage errors are non-fatal. */
export function loadWizardDraft(
  storage: WizardStorageLike | null | undefined,
  key = WIZARD_STORAGE_KEY,
): Partial<WizardState> | null {
  if (!storage) return null;
  try {
    const saved = storage.getItem(key);
    return saved ? parseWizardState(saved) : null;
  } catch {
    return null;
  }
}

/** Persists the local draft; returns false when storage is unavailable or full. */
export function saveWizardDraft(
  storage: WizardStorageLike | null | undefined,
  state: WizardState,
  key = WIZARD_STORAGE_KEY,
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(key, serializeWizardState(state));
    return true;
  } catch {
    return false;
  }
}

export function clearWizardDraft(
  storage: WizardStorageLike | null | undefined,
  key = WIZARD_STORAGE_KEY,
): boolean {
  if (!storage) return false;
  try {
    storage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

export function getSessionStorageSafely(): WizardStorageLike | null {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : null;
  } catch {
    return null;
  }
}
