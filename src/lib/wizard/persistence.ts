import {
  createInitialWizardState,
  parseWizardState,
  serializeWizardState,
  WIZARD_STORAGE_KEY,
  type WizardState,
} from './state';

export const WIZARD_COMPLETION_MARKER_KEY = 'secret-santa-wizard-completion-v1';

export type WizardDraftCleanupOutcome = 'cleared' | 'reset' | 'blocked' | 'failed';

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

export function resetWizardDraftToBlank(
  storage: WizardStorageLike | null | undefined,
  key = WIZARD_STORAGE_KEY,
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(key, serializeWizardState(createInitialWizardState()));
    return true;
  } catch {
    return false;
  }
}

export function markWizardDraftCompleted(
  storage: WizardStorageLike | null | undefined,
  key = WIZARD_COMPLETION_MARKER_KEY,
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(key, 'completed');
    return true;
  } catch {
    return false;
  }
}

export function hasWizardCompletionMarker(
  storage: WizardStorageLike | null | undefined,
  key = WIZARD_COMPLETION_MARKER_KEY,
): boolean {
  if (!storage) return false;
  try {
    return storage.getItem(key) !== null;
  } catch {
    return false;
  }
}

export function clearWizardCompletionMarker(
  storage: WizardStorageLike | null | undefined,
  key = WIZARD_COMPLETION_MARKER_KEY,
): boolean {
  if (!storage) return false;
  try {
    storage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

/**
 * Clears the draft after a successful completion. When removal fails, resets
 * the draft to blank and, if that also fails, writes a last-resort marker so a
 * stale saved draft is not restored silently into a duplicate submission.
 */
export function clearWizardDraftForCompletion(
  storage: WizardStorageLike | null | undefined,
  key = WIZARD_STORAGE_KEY,
  markerKey = WIZARD_COMPLETION_MARKER_KEY,
): WizardDraftCleanupOutcome {
  if (clearWizardDraft(storage, key)) return 'cleared';
  if (resetWizardDraftToBlank(storage, key)) return 'reset';
  if (markWizardDraftCompleted(storage, markerKey)) return 'blocked';
  return 'failed';
}

export interface WizardDraftHydrationResult {
  restored: Partial<WizardState> | null;
  blockedByCompletion: boolean;
}

/**
 * Loads a draft for hydration, unless a previous completion could not remove
 * the stale draft. In that case the draft is discarded (and cleaned up when
 * possible) so it cannot silently lead to a duplicate completion.
 */
export function loadWizardDraftForHydration(
  storage: WizardStorageLike | null | undefined,
  key = WIZARD_STORAGE_KEY,
  markerKey = WIZARD_COMPLETION_MARKER_KEY,
): WizardDraftHydrationResult {
  if (!hasWizardCompletionMarker(storage, markerKey)) {
    return { restored: loadWizardDraft(storage, key), blockedByCompletion: false };
  }
  const cleaned = clearWizardDraft(storage, key) || resetWizardDraftToBlank(storage, key);
  if (cleaned) clearWizardCompletionMarker(storage, markerKey);
  return { restored: null, blockedByCompletion: true };
}

export function getSessionStorageSafely(): WizardStorageLike | null {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : null;
  } catch {
    return null;
  }
}
