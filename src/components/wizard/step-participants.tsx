'use client';

import { Plus } from 'lucide-react';
import { MAX_GROUP_SIZE } from '@/lib/validation/schemas';
import {
  addParticipantSlotBatch,
  getNonOrganiserParticipants,
  getOrganiser,
} from '@/lib/wizard/model';
import { WIZARD_NAME_MAX_LENGTH } from '@/lib/wizard/validation';
import type { WizardParticipant } from '@/lib/wizard/state';
import type { StepComponentProps } from './step-types';
import { FieldError, StepHeading } from './step-utils';

export function StepParticipants({ draft, errors, showErrors, onPatch }: StepComponentProps) {
  const organiser = getOrganiser(draft);
  const nonOrganisers = getNonOrganiserParticipants(draft);
  const rootError = showErrors ? errors.participants : undefined;
  const organiserRowError =
    organiser && showErrors ? errors[`participant.${organiser.id}`] : undefined;
  const organiserLabel = organiser
    ? `${organiser.name.trim()}${organiser.participatesInDraw ? '' : " (isn't drawing a name)"}`
    : '';
  const remainingSlots = MAX_GROUP_SIZE - draft.participants.length;
  const batchSize = Math.min(3, Math.max(0, remainingSlots));
  const atLimit = remainingSlots <= 0;
  const addSlotsLabel = atLimit
    ? 'Maximum of 500 names reached'
    : `Add ${batchSize} more ${batchSize === 1 ? 'name' : 'names'}`;

  function updateParticipant(participantId: string, name: string) {
    onPatch({
      participants: draft.participants.map((participant) =>
        participant.id === participantId ? { ...participant, name } : participant,
      ),
    });
  }

  function addBatch() {
    const next = addParticipantSlotBatch(draft);
    if (next.participants !== draft.participants) {
      onPatch({ participants: next.participants });
    }
  }

  return (
    <div className="step-form">
      <StepHeading>Who are you drawing names with?</StepHeading>

      <p className="step-intro">
        Add the people taking part. Empty rows are ignored, and you need at least 3 people drawing
        names.
      </p>

      {rootError ? (
        <div className="form-alert" role="alert" tabIndex={-1} data-error-focus="true">
          {rootError}
        </div>
      ) : null}

      <div className="participant-list">
        <div className="participant-row organiser-row">
          <label className="wizard-sr-only" htmlFor="participant-organiser">
            Organiser
          </label>
          <input
            id="participant-organiser"
            className="text-input"
            type="text"
            value={organiserLabel}
            readOnly
            disabled
            aria-describedby={organiserRowError ? 'participant-organiser-error' : undefined}
          />
          <FieldError id="participant-organiser-error" message={organiserRowError} />
        </div>

        {nonOrganisers.map((participant, index) => {
          const displayNumber = index + 2;
          const fieldId = `participant-${displayNumber}-${participant.id}`;
          const error = showErrors ? errors[`participant.${participant.id}`] : undefined;
          return (
            <div className="participant-row" key={participant.id}>
              <label className="wizard-sr-only" htmlFor={fieldId}>
                Add name {displayNumber}
              </label>
              <input
                id={fieldId}
                className={`text-input${error ? ' has-error' : ''}`}
                type="text"
                name={`participant-${displayNumber}`}
                value={participant.name}
                onChange={(event) => updateParticipant(participant.id, event.target.value)}
                placeholder={`Add name ${displayNumber}`}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="sentences"
                spellCheck={false}
                maxLength={WIZARD_NAME_MAX_LENGTH}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? `${fieldId}-error` : undefined}
              />
              <FieldError id={`${fieldId}-error`} message={error} />
            </div>
          );
        })}
      </div>

      <button
        type="button"
        className="add-slot-button"
        onClick={addBatch}
        disabled={atLimit}
        title={addSlotsLabel}
      >
        <Plus size={20} aria-hidden="true" />
        <span>{atLimit ? 'Maximum of 500 names reached' : addSlotsLabel}</span>
      </button>

      <div className="add-names-note">
        <strong>Add names later</strong>
        <p>You can add names later or let members add their own.</p>
      </div>
    </div>
  );
}

export type { WizardParticipant };
