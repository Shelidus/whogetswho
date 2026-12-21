'use client';

import { ArrowLeft, ArrowRight, Gift, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useReducer } from 'react';
import { readStepFromSearch, resolveInitialStep, withStepParam } from '@/lib/wizard/navigation';
import {
  createInitialWizardState,
  parseWizardState,
  serializeWizardState,
  WIZARD_STEPS,
  WIZARD_STORAGE_KEY,
  wizardReducer,
  type WizardAction,
  type WizardState,
  type WizardStepIndex,
} from '@/lib/wizard/state';

interface WizardShellState {
  draft: WizardState;
  hydrated: boolean;
}

type WizardShellAction =
  | WizardAction
  | { type: 'finish-hydration'; restored: Partial<WizardState>; step: WizardStepIndex };

function createInitialShellState(): WizardShellState {
  return { draft: createInitialWizardState(), hydrated: false };
}

function shellReducer(state: WizardShellState, action: WizardShellAction): WizardShellState {
  if (action.type === 'finish-hydration') {
    const restoredDraft = wizardReducer(state.draft, {
      type: 'hydrate',
      state: action.restored,
    });
    const steppedDraft = wizardReducer(restoredDraft, {
      type: 'go-to-step',
      step: action.step,
    });
    return { draft: steppedDraft, hydrated: true };
  }

  return { ...state, draft: wizardReducer(state.draft, action) };
}

export function WizardShell() {
  const [state, dispatch] = useReducer(shellReducer, undefined, createInitialShellState);
  const { draft, hydrated } = state;
  const currentStep = draft.currentStep;
  const step = WIZARD_STEPS[currentStep];
  const percentComplete = useMemo(
    () => Math.round(((currentStep + 1) / WIZARD_STEPS.length) * 100),
    [currentStep],
  );

  useEffect(() => {
    let restored: Partial<WizardState> | null = null;
    try {
      const saved = window.sessionStorage.getItem(WIZARD_STORAGE_KEY);
      if (saved) restored = parseWizardState(saved);
    } catch {
      // Storage can be disabled by browser privacy settings; the in-memory draft still works.
    }

    const search = window.location.search;
    const initialStep = resolveInitialStep(search, restored);
    dispatch({ type: 'finish-hydration', restored: restored ?? {}, step: initialStep });

    if (initialStep > 0 && readStepFromSearch(search) !== initialStep) {
      window.history.replaceState(null, '', withStepParam(window.location.href, initialStep));
    }

    function restoreStepFromHistory() {
      const nextStep = readStepFromSearch(window.location.search) ?? 0;
      dispatch({ type: 'go-to-step', step: nextStep });
    }

    window.addEventListener('popstate', restoreStepFromHistory);
    return () => window.removeEventListener('popstate', restoreStepFromHistory);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      window.sessionStorage.setItem(WIZARD_STORAGE_KEY, serializeWizardState(draft));
    } catch {
      // Keep navigation usable when sessionStorage is unavailable.
    }
  }, [draft, hydrated]);

  const navigate = useCallback(
    (action: 'previous-step' | 'next-step') => {
      const next = wizardReducer(draft, { type: action });
      if (next.currentStep === draft.currentStep) return;
      dispatch({ type: action });
      window.history.pushState(null, '', withStepParam(window.location.href, next.currentStep));
    },
    [draft],
  );

  const goToStep = useCallback(
    (target: number) => {
      const next = wizardReducer(draft, { type: 'go-to-step', step: target });
      if (next.currentStep === draft.currentStep) return;
      dispatch({ type: 'go-to-step', step: target });
      window.history.pushState(null, '', withStepParam(window.location.href, next.currentStep));
    },
    [draft],
  );

  const progressLabel = `${currentStep + 1} of ${WIZARD_STEPS.length}`;

  return (
    <main className="wizard-page min-h-screen px-4 py-5 sm:px-8 sm:py-8">
      <div className="wizard-frame mx-auto flex min-h-[calc(100vh-2.5rem)] w-full max-w-6xl flex-col sm:min-h-[calc(100vh-4rem)]">
        <header className="wizard-header flex items-center justify-between gap-4">
          <Link className="brand-lockup" href="/" aria-label="Secret Santa Planner home">
            <span className="brand-mark" aria-hidden="true">
              <Gift size={20} strokeWidth={2.2} />
            </span>
            <span className="brand-name">
              Merry<span>Meet</span>
            </span>
          </Link>
          <div className="save-indicator" role="status">
            <span className="save-dot" aria-hidden="true" />
            {hydrated ? 'Draft saved on this device' : 'Restoring your draft'}
          </div>
        </header>

        <section className="wizard-layout" aria-label="Secret Santa setup">
          <aside className="wizard-aside">
            <div className="aside-orbit orbit-one" aria-hidden="true" />
            <div className="aside-orbit orbit-two" aria-hidden="true" />
            <div className="aside-content">
              <span className="eyebrow">
                <Sparkles size={14} aria-hidden="true" /> A little joy, thoughtfully planned
              </span>
              <h1>
                Make a moment
                <br />
                worth <em>giving.</em>
              </h1>
              <p>
                Set up your celebration at your own pace. Your progress stays saved in this browser.
              </p>
              <div className="aside-decoration" aria-hidden="true">
                <span className="gift-box gift-box-one">
                  <i />
                </span>
                <span className="gift-box gift-box-two">
                  <i />
                </span>
                <span className="gift-spark spark-a">✳</span>
                <span className="gift-spark spark-b">✦</span>
              </div>
              <div className="aside-footer">
                <span className="tiny-stars" aria-hidden="true">
                  ✦ ✦ ✦
                </span>
                <span>Made for the joy of giving</span>
              </div>
            </div>
          </aside>

          <section className="wizard-panel">
            <div className="wizard-panel-top">
              <div className="step-kicker">
                <span>YOUR CELEBRATION</span>
                <span className="step-count">{progressLabel}</span>
              </div>
              <div
                className="progress-track"
                role="progressbar"
                aria-label="Setup progress"
                aria-valuemin={1}
                aria-valuemax={WIZARD_STEPS.length}
                aria-valuenow={currentStep + 1}
                aria-valuetext={`${progressLabel}: ${step.title}`}
              >
                <div className="progress-fill" style={{ width: `${percentComplete}%` }} />
              </div>
              <nav className="step-nav" aria-label="Wizard steps">
                {WIZARD_STEPS.map((item, index) => {
                  const isCurrent = currentStep === index;
                  const isComplete = currentStep > index;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`step-nav-item${isCurrent ? ' current' : ''}${isComplete ? ' complete' : ''}`}
                      aria-current={isCurrent ? 'step' : undefined}
                      aria-label={`Step ${index + 1}: ${item.title}`}
                      onClick={() => goToStep(index)}
                    >
                      <span className="step-nav-dot" aria-hidden="true">
                        {isComplete ? '✓' : index + 1}
                      </span>
                      <span className="step-nav-label">{item.shortTitle}</span>
                    </button>
                  );
                })}
              </nav>
            </div>

            <div className="step-content" aria-live="polite">
              <div className="step-number">STEP {String(currentStep + 1).padStart(2, '0')}</div>
              <h2>{step.title}</h2>
              <p className="step-intro">
                The setup flow is ready. The form for {step.title.toLowerCase()} will be added in a
                later increment.
              </p>
              <div className="placeholder-card">
                <div className="placeholder-icon" aria-hidden="true">
                  <Sparkles size={22} />
                </div>
                <div>
                  <strong>{step.title}</strong>
                  <p>Step form not implemented yet</p>
                </div>
                <span className="placeholder-badge">FOUNDATION</span>
              </div>
            </div>

            <footer className="wizard-actions">
              <button
                className="back-button"
                type="button"
                onClick={() => navigate('previous-step')}
                disabled={currentStep === 0}
              >
                <ArrowLeft size={17} aria-hidden="true" /> Back
              </button>
              <button
                className="continue-button"
                type="button"
                onClick={() => navigate('next-step')}
                disabled={currentStep === WIZARD_STEPS.length - 1}
              >
                Continue <ArrowRight size={17} aria-hidden="true" />
              </button>
            </footer>
            <div className="mobile-step-note" aria-hidden="true">
              Step {progressLabel} · {step.title}
            </div>
          </section>
        </section>

        <footer className="page-footer">
          <span>Thoughtful gatherings, made simple.</span>
          <span>
            Private by design <i>·</i> Yours to organise
          </span>
        </footer>
      </div>
    </main>
  );
}
