'use client';

import { Pencil } from 'lucide-react';
import { useState } from 'react';
import { getEventDates } from '@/lib/wizard/catalog';
import type { StepComponentProps } from './step-types';
import { FieldError, StepHeading } from './step-utils';

export function StepEventDate({ draft, errors, showErrors, onPatch }: StepComponentProps) {
  const dates = getEventDates(draft.occasion);
  const [customOpen, setCustomOpen] = useState(() => {
    if (dates.length === 0) return true;
    return draft.eventDate !== null && !dates.some((date) => date.value === draft.eventDate);
  });
  const error = showErrors ? errors.eventDate : undefined;
  const celebrationLabel = draft.groupName.trim() || 'your celebration';

  function choosePresetDate(value: string) {
    setCustomOpen(false);
    onPatch({ eventDate: value });
  }

  function chooseOtherDate() {
    setCustomOpen(true);
    if (draft.eventDate !== null && dates.some((date) => date.value === draft.eventDate)) {
      onPatch({ eventDate: null });
    }
  }

  function updateCustomDate(value: string) {
    setCustomOpen(true);
    onPatch({ eventDate: value.trim() ? value : null });
  }

  return (
    <div className="step-form">
      <StepHeading>When are you celebrating {celebrationLabel}?</StepHeading>

      <fieldset className="form-fieldset" aria-describedby={error ? 'event-date-error' : undefined}>
        <legend className="wizard-sr-only">Event date</legend>
        <div className="date-grid">
          {dates.map((date) => {
            const isSelected = !customOpen && draft.eventDate === date.value;
            return (
              <label
                className={`option-card date-option${isSelected ? ' selected' : ''}`}
                key={date.value}
              >
                <input
                  className="wizard-sr-only"
                  type="radio"
                  name="event-date"
                  value={date.value}
                  checked={isSelected}
                  onChange={() => choosePresetDate(date.value)}
                />
                <span>{date.label}</span>
              </label>
            );
          })}

          <label
            className={`option-card date-option other-date-option${customOpen ? ' selected' : ''}`}
          >
            <input
              className="wizard-sr-only"
              type="radio"
              name="event-date"
              value="other"
              checked={customOpen}
              onChange={chooseOtherDate}
            />
            <span>
              Other <Pencil size={15} aria-hidden="true" />
            </span>
          </label>
        </div>
      </fieldset>

      {customOpen ? (
        <div className="form-field custom-date-field">
          <label className="field-label" htmlFor="custom-event-date">
            Choose a date
          </label>
          <input
            id="custom-event-date"
            className={`text-input${error ? ' has-error' : ''}`}
            type="date"
            name="custom-event-date"
            value={draft.eventDate ?? ''}
            onChange={(event) => updateCustomDate(event.target.value)}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? 'event-date-error' : undefined}
          />
        </div>
      ) : null}

      <FieldError id="event-date-error" message={error} />
    </div>
  );
}
