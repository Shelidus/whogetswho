'use client';

import { normalizeEmail } from '@/lib/wizard/validation';
import type { StepComponentProps } from './step-types';
import { FieldError, StepHeading } from './step-utils';

export function StepEmail({ draft, errors, showErrors, onPatch }: StepComponentProps) {
  const error = showErrors ? errors.organiserEmail : undefined;

  function handleBlur() {
    const normalized = normalizeEmail(draft.organiserEmail);
    if (normalized !== draft.organiserEmail) {
      onPatch({ organiserEmail: normalized });
    }
  }

  return (
    <div className="step-form">
      <StepHeading intro="We’ll send you an email to confirm your celebration.">
        What’s your email?
      </StepHeading>

      <div className="form-field">
        <label className="wizard-sr-only" htmlFor="organiser-email">
          Your email
        </label>
        <input
          id="organiser-email"
          className={`text-input${error ? ' has-error' : ''}`}
          type="email"
          name="organiser-email"
          value={draft.organiserEmail}
          onChange={(event) => onPatch({ organiserEmail: event.target.value })}
          onBlur={handleBlur}
          placeholder="Enter your email"
          autoComplete="email"
          inputMode="email"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? 'organiser-email-error' : undefined}
        />
        <FieldError id="organiser-email-error" message={error} />
      </div>
    </div>
  );
}
