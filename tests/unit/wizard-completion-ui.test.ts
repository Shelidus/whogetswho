import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { StepConfirm } from '@/components/wizard/step-confirm';
import { WizardBrand } from '@/components/wizard/wizard-brand';
import {
  addBeforeUnloadGuard,
  areWizardNavigationControlsLocked,
  getCompletionDraftIndicator,
  getCompletionDraftWarning,
  resolveDisplayedWizardStep,
} from '@/lib/wizard/completion-ui';
import { createInitialWizardOtpUiState } from '@/components/wizard/step-types';
import { createInitialWizardState, WIZARD_STEPS, type WizardStepIndex } from '@/lib/wizard/state';
import type { WizardGroupCompletionSuccess } from '@/lib/wizard/api';

const COMPLETION: WizardGroupCompletionSuccess = {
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
  participants: ['organiser', 'participant-1', 'participant-2'].map((clientId, index) => ({
    id: `30000000-0000-4000-8000-00000000000${index + 1}`,
    clientId,
    name: ['Alex', 'Sam', 'Jordan'][index]!,
    participatesInDraw: true,
    isOrganiser: index === 0,
    inviteStatus: 'pending',
    createdAt: '2026-12-22T12:00:00.000Z',
    inviteUrl: `https://planner.example.test/i/one-time-token-${index + 1}`,
  })),
  participantCount: 3,
};

function renderConfirm(options: { saving?: boolean; completion?: boolean; warning?: string } = {}) {
  const initialOtp = createInitialWizardOtpUiState();
  return renderToStaticMarkup(
    createElement(StepConfirm, {
      draft: createInitialWizardState(),
      errors: {},
      showErrors: false,
      onPatch: () => {},
      onEditStep: () => {},
      otp: {
        ...initialOtp,
        verifyStatus: 'verified',
        saveStatus: options.saving ? 'saving' : 'idle',
      },
      completion: options.completion ? COMPLETION : null,
      draftCleanupWarning: options.warning ?? null,
      onRequestOtp: () => {},
      onVerifyOtp: () => {},
      onCreateGroup: () => {},
      onGoToEmail: () => {},
    }),
  );
}

describe('wizard completion UI guards', () => {
  it('locks wizard controls during completion and keeps the success step displayed', () => {
    expect(areWizardNavigationControlsLocked(false, false)).toBe(false);
    expect(areWizardNavigationControlsLocked(true, false)).toBe(true);
    expect(areWizardNavigationControlsLocked(false, true)).toBe(true);
    expect(areWizardNavigationControlsLocked(true, true)).toBe(true);

    for (let index = 0; index < WIZARD_STEPS.length; index += 1) {
      const step = index as WizardStepIndex;
      expect(resolveDisplayedWizardStep(step, false)).toBe(step);
      expect(resolveDisplayedWizardStep(step, true)).toBe(8);
    }
  });

  it('disables confirmation-step edit buttons while completion is being saved', () => {
    const html = renderConfirm({ saving: true });
    const editButtons = html.match(/<button[^>]*class="edit-step-button"[^>]*>/g) ?? [];
    expect(editButtons.length).toBeGreaterThan(0);
    for (const button of editButtons) {
      expect(button).toContain('disabled=""');
    }
    expect(html).toContain('Creating celebration…');
  });

  it('keeps edit buttons usable when completion is not in flight', () => {
    const html = renderConfirm({ saving: false });
    const editButtons = html.match(/<button[^>]*class="edit-step-button"[^>]*>/g) ?? [];
    expect(editButtons.length).toBeGreaterThan(0);
    for (const button of editButtons) {
      expect(button).not.toContain('disabled=""');
    }
  });

  it('renders the terminal completion screen with a draft-cleanup warning and post-creation links', () => {
    const warning = getCompletionDraftWarning('reset');
    expect(warning).toBeTruthy();
    const html = renderConfirm({ completion: true, warning: warning ?? undefined });
    expect(html).toContain('Your celebration is ready');
    expect(html).toContain('One-time invitation links');
    expect(html).toContain(`href="/groups/${COMPLETION.group.id}"`);
    expect(html).toContain('Open group console');
    expect(html).toContain('href="/dashboard"');
    expect(html).toContain('Go to dashboard');
    expect(html).toContain('role="alert"');
    expect(html).toContain(warning!);
  });

  it('never reports the draft as cleared after a cleanup failure', () => {
    expect(getCompletionDraftIndicator('cleared')).toBe('Celebration created — draft cleared');
    for (const outcome of ['reset', 'blocked', 'failed'] as const) {
      expect(getCompletionDraftIndicator(outcome)).not.toBe('Celebration created — draft cleared');
      expect(getCompletionDraftIndicator(outcome)).not.toContain('draft cleared');
      expect(getCompletionDraftWarning(outcome)).toBeTruthy();
    }
    expect(getCompletionDraftWarning('cleared')).toBeNull();
  });

  it('locks the brand home link once completion starts or succeeds, and unlocks it otherwise', () => {
    const lockedHtml = renderToStaticMarkup(createElement(WizardBrand, { locked: true }));
    expect(lockedHtml).not.toContain('href="/"');
    expect(lockedHtml).toContain('aria-disabled="true"');
    expect(lockedHtml).toContain('one-time invitation links');

    const unlockedHtml = renderToStaticMarkup(createElement(WizardBrand, { locked: false }));
    expect(unlockedHtml).toContain('href="/"');
    expect(unlockedHtml).not.toContain('aria-disabled="true"');
  });

  it('guards browser unload only after completion and cleans up its listener', () => {
    let currentListener: ((event: BeforeUnloadEvent) => void) | null = null;
    const target = {
      addEventListener: vi.fn(
        (_type: 'beforeunload', listener: (event: BeforeUnloadEvent) => void) => {
          currentListener = listener;
        },
      ),
      removeEventListener: vi.fn(
        (_type: 'beforeunload', listener: (event: BeforeUnloadEvent) => void) => {
          if (currentListener === listener) currentListener = null;
        },
      ),
    };

    const inactiveCleanup = addBeforeUnloadGuard(target, false);
    expect(target.addEventListener).not.toHaveBeenCalled();
    inactiveCleanup();
    expect(target.removeEventListener).not.toHaveBeenCalled();

    const cleanup = addBeforeUnloadGuard(target, true);
    expect(target.addEventListener).toHaveBeenCalledTimes(1);
    const listener = currentListener as ((event: BeforeUnloadEvent) => void) | null;
    expect(listener).not.toBeNull();
    const event = {
      preventDefault: vi.fn(),
      returnValue: '',
    } as unknown as BeforeUnloadEvent;
    listener?.(event);
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    expect(event.returnValue).toBe('');

    cleanup();
    expect(target.removeEventListener).toHaveBeenCalledTimes(1);
    expect(currentListener).toBeNull();
  });
});
