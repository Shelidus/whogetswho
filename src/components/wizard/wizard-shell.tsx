'use client';

import { ArrowLeft, ArrowRight, Gift, Sparkles } from 'lucide-react';
import { useCallback, useEffect, useMemo, useReducer, useState } from 'react';
import {
  createInitialWizardState,
  parseWizardState,
  serializeWizardState,
  WIZARD_STEPS,
  WIZARD_STORAGE_KEY,
  wizardReducer,
} from '@/lib/wizard/state';

function readInitialStep(): number {
  if (typeof window === 'undefined') return 0;
  const value = Number(new URLSearchParams(window.location.search).get('step') ?? '0');
  return Number.isInteger(value) && value >= 0 && value < WIZARD_STEPS.length ? value : 0;
}

export function WizardShell() {
  const [state, dispatch] = useReducer(wizardReducer, undefined, createInitialWizardState);
  const [hydrated, setHydrated] = useState(false);
  const step = WIZARD_STEPS[state.currentStep];
  const percentComplete = useMemo(
    () => Math.round(((state.currentStep + 1) / WIZARD_STEPS.length) * 100),
    [state.currentStep],
  );

  useEffect(() => {
    try {
      const saved = window.sessionStorage.getItem(WIZARD_STORAGE_KEY);
      if (saved) {
        const restored = parseWizardState(saved);
        if (restored) dispatch({ type: 'hydrate', state: restored });
      }
    } catch {
      // Storage can be disabled by browser privacy settings; the in-memory draft still works.
    }
    const initialStep = readInitialStep();
    if (initialStep > 0) dispatch({ type: 'go-to-step', step: initialStep });
    setHydrated(true);

    function restoreStepFromHistory() {
      const nextStep = readInitialStep();
      dispatch({ type: 'go-to-step', step: nextStep });
    }
    window.addEventListener('popstate', restoreStepFromHistory);
    return () => window.removeEventListener('popstate', restoreStepFromHistory);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      window.sessionStorage.setItem(WIZARD_STORAGE_KEY, serializeWizardState(state));
    } catch {
      // Keep navigation usable when sessionStorage is unavailable.
    }
  }, [hydrated, state]);

  const navigate = useCallback((action: 'previous-step' | 'next-step') => {
    const next = wizardReducer(state, { type: action });
    if (next.currentStep === state.currentStep) return;
    dispatch({ type: action });
    const url = new URL(window.location.href);
    url.searchParams.set('step', String(next.currentStep));
    window.history.pushState(null, '', url);
  }, [state]);

  const goToStep = useCallback((target: number) => {
    if (target === state.currentStep) return;
    const next = wizardReducer(state, { type: 'go-to-step', step: target });
    if (next.currentStep === state.currentStep) return;
    dispatch({ type: 'go-to-step', step: target });
    const url = new URL(window.location.href);
    url.searchParams.set('step', String(next.currentStep));
    window.history.pushState(null, '', url);
  }, [state]);

  const progressLabel = `${state.currentStep + 1} of ${WIZARD_STEPS.length}`;

  return (
    <main className="wizard-page min-h-screen px-4 py-5 sm:px-8 sm:py-8">
      <div className="mx-auto flex min-h-[calc(100vh-2.5rem)] w-full max-w-6xl flex-col sm:min-h-[calc(100vh-4rem)]">
        <header className="flex items-center justify-between gap-4">
          <a className="brand-lockup" href="/" aria-label="Secret Santa Planner home">
            <span className="brand-mark"><Gift size={20} strokeWidth={2.2} /></span>
            <span className="brand-name">Merry<span>Meet</span></span>
          </a>
          <div className="save-indicator" aria-live="polite">
            <span className="save-dot" />
            {hydrated ? 'Draft saved on this device' : 'Restoring your draft'}
          </div>
        </header>

        <section className="wizard-layout" aria-label="Secret Santa setup">
          <aside className="wizard-aside">
            <div className="aside-orbit orbit-one" />
            <div className="aside-orbit orbit-two" />
            <div className="aside-content">
              <span className="eyebrow"><Sparkles size={14} /> A little joy, thoughtfully planned</span>
              <h1>Make a moment<br />worth <em>giving.</em></h1>
              <p>Set up your celebration at your own pace. Your progress stays saved in this browser.</p>
              <div className="aside-decoration" aria-hidden="true">
                <span className="gift-box gift-box-one"><i /></span>
                <span className="gift-box gift-box-two"><i /></span>
                <span className="gift-spark spark-a">✳</span>
                <span className="gift-spark spark-b">✦</span>
              </div>
              <div className="aside-footer"><span className="tiny-stars">✦ ✦ ✦</span><span>Made for the joy of giving</span></div>
            </div>
          </aside>

          <section className="wizard-panel">
            <div className="wizard-panel-top">
              <div className="step-kicker"><span>YOUR CELEBRATION</span><span className="step-count">{progressLabel}</span></div>
              <div
                className="progress-track"
                role="progressbar"
                aria-label="Setup progress"
                aria-valuemin={1}
                aria-valuemax={WIZARD_STEPS.length}
                aria-valuenow={state.currentStep + 1}
              >
                <div className="progress-fill" style={{ width: `${percentComplete}%` }} />
              </div>
              <nav className="step-nav" aria-label="Wizard steps">
                {WIZARD_STEPS.map((item, index) => {
                  const isCurrent = state.currentStep === index;
                  const isComplete = state.currentStep > index;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`step-nav-item${isCurrent ? ' current' : ''}${isComplete ? ' complete' : ''}`}
                      aria-current={isCurrent ? 'step' : undefined}
                      aria-label={`Step ${index + 1}: ${item.title}`}
                      onClick={() => goToStep(index)}
                    >
                      <span className="step-nav-dot">{isComplete ? '✓' : index + 1}</span>
                      <span className="step-nav-label">{item.shortTitle}</span>
                    </button>
                  );
                })}
              </nav>
            </div>

            <div className="step-content" aria-live="polite">
              <div className="step-number">STEP {String(state.currentStep + 1).padStart(2, '0')}</div>
              <h2>{step.title}</h2>
              <p className="step-intro">This is the setup framework. The {step.title.toLowerCase()} form will be added in a later increment.</p>
              <div className="placeholder-card">
                <div className="placeholder-icon"><Sparkles size={22} /></div>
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
                disabled={state.currentStep === 0}
              >
                <ArrowLeft size={17} /> Back
              </button>
              <button
                className="continue-button"
                type="button"
                onClick={() => navigate('next-step')}
                disabled={state.currentStep === WIZARD_STEPS.length - 1}
              >
                Continue <ArrowRight size={17} />
              </button>
            </footer>
            <div className="mobile-step-note">Step {progressLabel} · {step.title}</div>
          </section>
        </section>

        <footer className="page-footer">
          <span>Thoughtful gatherings, made simple.</span>
          <span>Private by design <i>·</i> Yours to organise</span>
        </footer>
      </div>
    </main>
  );
}
