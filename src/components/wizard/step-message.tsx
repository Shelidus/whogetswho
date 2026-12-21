'use client';

import { X } from 'lucide-react';
import { MESSAGE_MAX_LENGTH } from '@/lib/validation/schemas';
import type { StepComponentProps } from './step-types';
import { FieldError, StepHeading } from './step-utils';

export function StepMessage({ draft, errors, showErrors, onPatch }: StepComponentProps) {
  const error = showErrors ? errors.message : undefined;
  const length = draft.invitationMessage.length;
  const describedBy = [error ? 'message-error' : null, 'message-count'].filter(Boolean).join(' ');

  return (
    <div className="step-form">
      <StepHeading>What’s your message for the group?</StepHeading>

      <div className="form-field">
        <label className="wizard-sr-only" htmlFor="invitation-message">
          Message for the group
        </label>
        <div className="textarea-wrap">
          <textarea
            id="invitation-message"
            className={`textarea-input${error ? ' has-error' : ''}`}
            name="invitation-message"
            value={draft.invitationMessage}
            onChange={(event) => onPatch({ invitationMessage: event.target.value })}
            placeholder="Write a message..."
            rows={5}
            maxLength={MESSAGE_MAX_LENGTH}
            aria-invalid={error ? true : undefined}
            aria-describedby={describedBy}
          />
          {length > 0 ? (
            <button
              type="button"
              className="clear-message-button"
              aria-label="Clear message"
              title="Clear message"
              onClick={() => onPatch({ invitationMessage: '' })}
            >
              <X size={17} aria-hidden="true" />
            </button>
          ) : null}
        </div>
        <div className="message-meta">
          <FieldError id="message-error" message={error} />
          <span id="message-count" className="char-count">
            {length.toLocaleString('en-US')} / {MESSAGE_MAX_LENGTH.toLocaleString('en-US')}
          </span>
        </div>
      </div>
    </div>
  );
}
