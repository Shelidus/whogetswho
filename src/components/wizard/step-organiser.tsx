'use client';

import { upsertOrganiser, getOrganiser } from '@/lib/wizard/model';
import { WIZARD_NAME_MAX_LENGTH } from '@/lib/wizard/validation';
import type { StepComponentProps } from './step-types';
import { FieldError, StepHeading } from './step-utils';

export function StepOrganiser({ draft, errors, showErrors, onPatch }: StepComponentProps) {
  const organiser = getOrganiser(draft);
  const name = organiser?.name ?? '';
  const includeInDraw = organiser?.participatesInDraw ?? true;
  const error = showErrors ? errors.organiserName : undefined;

  function updateName(nextName: string) {
    onPatch({
      participants: upsertOrganiser(draft.participants, nextName, includeInDraw),
    });
  }

  function updateInclude(nextInclude: boolean) {
    onPatch({
      participants: upsertOrganiser(draft.participants, name, nextInclude),
    });
  }

  return (
    <div className="step-form">
      <StepHeading>What’s your name?</StepHeading>

      <div className="form-field">
        <label className="wizard-sr-only" htmlFor="organiser-name">
          Your name
        </label>
        <input
          id="organiser-name"
          className={`text-input${error ? ' has-error' : ''}`}
          type="text"
          name="organiser-name"
          value={name}
          onChange={(event) => updateName(event.target.value)}
          placeholder="Enter your name"
          autoComplete="name"
          autoCapitalize="words"
          autoCorrect="off"
          maxLength={WIZARD_NAME_MAX_LENGTH}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? 'organiser-name-error' : undefined}
        />
        <FieldError id="organiser-name-error" message={error} />
      </div>

      <label className="checkbox-field">
        <input
          type="checkbox"
          checked={includeInDraw}
          onChange={(event) => updateInclude(event.target.checked)}
        />
        <span>Include me (the organiser) in the draw</span>
      </label>

      <div className={`organiser-status${includeInDraw ? ' included' : ' excluded'}`} role="status">
        <strong>
          {includeInDraw ? 'You’re included in the draw!' : 'You’re not included in the draw!'}
        </strong>
        <span>
          {includeInDraw
            ? 'As the organiser, you will be drawing a name.'
            : 'As the organiser, you won’t be drawing a name, just managing the celebration.'}
        </span>
      </div>
    </div>
  );
}
