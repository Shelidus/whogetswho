'use client';

import { useState } from 'react';
import { INITIAL_VISIBLE_EVENT_COUNT, WIZARD_EVENTS, findEventPreset } from '@/lib/wizard/catalog';
import { selectEventOccasion, selectGroupName } from '@/lib/wizard/review';
import { WIZARD_GROUP_NAME_MAX_LENGTH } from '@/lib/wizard/validation';
import type { StepComponentProps } from './step-types';
import { FieldError, StepHeading } from './step-utils';

export function StepEvent({ draft, errors, showErrors, onPatch }: StepComponentProps) {
  const [showAll, setShowAll] = useState(() => {
    const selected = findEventPreset(draft.occasion);
    return selected ? !selected.initiallyVisible : false;
  });

  const selectedEvent = findEventPreset(draft.occasion);
  const visibleEvents = showAll
    ? WIZARD_EVENTS
    : WIZARD_EVENTS.slice(0, INITIAL_VISIBLE_EVENT_COUNT);
  const occasionError = showErrors ? errors.occasion : undefined;
  const groupNameError = showErrors ? errors.groupName : undefined;

  function chooseOccasion(occasion: string) {
    onPatch(selectEventOccasion(draft, occasion));
  }

  return (
    <div className="step-form">
      <StepHeading>What are you celebrating?</StepHeading>

      <fieldset
        className="form-fieldset"
        aria-describedby={occasionError ? 'occasion-error' : undefined}
      >
        <legend className="wizard-sr-only">Choose an occasion for your celebration</legend>
        <div className="event-grid" role="presentation">
          {visibleEvents.map((event) => {
            const isSelected = draft.occasion === event.name;
            return (
              <label
                className={`option-card event-option${isSelected ? ' selected' : ''}`}
                key={event.slug}
              >
                <input
                  className="wizard-sr-only"
                  type="radio"
                  name="occasion"
                  value={event.name}
                  checked={isSelected}
                  onChange={() => chooseOccasion(event.name)}
                />
                <span>{event.name}</span>
              </label>
            );
          })}
        </div>
      </fieldset>
      <FieldError id="occasion-error" message={occasionError} />

      {!showAll ? (
        <button
          type="button"
          className="text-button show-more-button"
          onClick={() => setShowAll(true)}
        >
          Show more
        </button>
      ) : null}

      {selectedEvent ? (
        <div className="form-field group-name-field">
          <label className="field-label" htmlFor="group-name">
            Name of celebration
          </label>
          <input
            id="group-name"
            className={`text-input${groupNameError ? ' has-error' : ''}`}
            type="text"
            name="group-name"
            value={draft.groupName}
            onChange={(event) => onPatch(selectGroupName(draft, event.target.value))}
            placeholder="Enter a celebration name"
            autoComplete="off"
            maxLength={WIZARD_GROUP_NAME_MAX_LENGTH}
            aria-invalid={groupNameError ? true : undefined}
            aria-describedby={groupNameError ? 'group-name-error' : undefined}
          />
          <FieldError id="group-name-error" message={groupNameError} />
        </div>
      ) : null}
    </div>
  );
}
