'use client';

import { Check, Pencil, X } from 'lucide-react';
import { useState } from 'react';
import {
  ApiClientError,
  getErrorMessage,
  getFieldErrorMessage,
  isUnauthenticatedError,
  redirectToSignIn,
  requestJson,
} from '@/lib/api-client';
import type { ConsoleGroup } from '@/lib/console/types';
import {
  formatBudgetInputValue,
  formatBudgetLabel,
  formatEventDateLabel,
  formatGroupTypeLabel,
  parseBudgetInput,
} from '@/lib/display';
import { OCCASION_PRESETS } from '@/lib/validation/schemas';

interface GroupSettingsCardProps {
  group: ConsoleGroup;
  onUpdated: (group: ConsoleGroup) => void;
}

interface GroupUpdateResponse {
  group: ConsoleGroup;
}

export function GroupSettingsCard({ group, onUpdated }: GroupSettingsCardProps) {
  const canEdit = group.status === 'draft' || group.status === 'open';
  const [isEditing, setIsEditing] = useState(false);
  const [title, setTitle] = useState(group.title);
  const [occasion, setOccasion] = useState(group.occasion);
  const [eventDate, setEventDate] = useState(group.eventDate ?? '');
  const [budgetInput, setBudgetInput] = useState(formatBudgetInputValue(group.budgetMinor));
  const [currency, setCurrency] = useState(group.currency);
  const [description, setDescription] = useState(group.description ?? '');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const editing = canEdit && isEditing;
  const occasionOptions = (OCCASION_PRESETS as readonly string[]).includes(group.occasion)
    ? [...OCCASION_PRESETS]
    : [group.occasion, ...OCCASION_PRESETS];

  function startEditing() {
    setTitle(group.title);
    setOccasion(group.occasion);
    setEventDate(group.eventDate ?? '');
    setBudgetInput(formatBudgetInputValue(group.budgetMinor));
    setCurrency(group.currency);
    setDescription(group.description ?? '');
    setFieldErrors({});
    setFormError(null);
    setSuccessMessage(null);
    setIsEditing(true);
  }

  function cancelEditing() {
    setIsEditing(false);
    setFieldErrors({});
    setFormError(null);
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;

    const nextFieldErrors: Record<string, string[]> = {};
    const trimmedTitle = title.trim();
    if (trimmedTitle.length === 0) {
      nextFieldErrors.title = ['Enter a celebration name.'];
    } else if (trimmedTitle.length > 64) {
      nextFieldErrors.title = ['Celebration name must be 64 characters or fewer.'];
    }

    const upperCurrency = currency.trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(upperCurrency)) {
      nextFieldErrors.currency = ['Currency must be a 3-letter ISO code.'];
    }

    const parsedBudget = parseBudgetInput(budgetInput);
    if (!parsedBudget.ok) {
      nextFieldErrors.budgetMinor = ['Enter a valid gift amount.'];
    }

    const trimmedDescription = description.trim();
    if (trimmedDescription.length > 2048) {
      nextFieldErrors.description = ['Message must be 2,048 characters or fewer.'];
    }

    if (Object.keys(nextFieldErrors).length > 0) {
      setFieldErrors(nextFieldErrors);
      setFormError('Please correct the celebration details and try again.');
      return;
    }

    setSaving(true);
    setFormError(null);
    setFieldErrors({});
    setSuccessMessage(null);
    try {
      const data = await requestJson<GroupUpdateResponse>(
        `/api/groups/${encodeURIComponent(group.id)}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            title: trimmedTitle,
            occasion,
            eventDate: eventDate ? eventDate : null,
            budgetMinor: parsedBudget.ok ? parsedBudget.value : null,
            currency: upperCurrency,
            description: trimmedDescription.length > 0 ? trimmedDescription : null,
          }),
        },
      );
      onUpdated(data.group);
      setIsEditing(false);
      setSuccessMessage('Celebration details saved.');
    } catch (error) {
      if (isUnauthenticatedError(error)) {
        redirectToSignIn(`/groups/${group.id}`);
        return;
      }
      if (error instanceof ApiClientError) {
        setFieldErrors(error.info.fieldErrors ?? {});
        setFormError(getErrorMessage(error));
      } else {
        setFormError('We could not save the celebration details. Please try again.');
      }
    } finally {
      setSaving(false);
    }
  }

  const eventDateLabel = formatEventDateLabel(group.eventDate);
  const budgetLabel = formatBudgetLabel(group.budgetMinor, group.currency);

  return (
    <section className="console-card" aria-labelledby="console-settings-heading">
      <div className="console-card-head">
        <div>
          <h2 id="console-settings-heading">Celebration details</h2>
          <p>Name, occasion, date, budget, and invitation message.</p>
        </div>
        {canEdit && !editing ? (
          <button
            type="button"
            className="app-button app-button-secondary app-button-sm"
            onClick={startEditing}
          >
            <Pencil size={14} aria-hidden="true" />
            Edit details
          </button>
        ) : null}
      </div>

      {successMessage ? (
        <div className="app-alert app-alert-success" role="status">
          <Check size={16} aria-hidden="true" />
          <span>{successMessage}</span>
        </div>
      ) : null}

      {editing ? (
        <form className="console-form" noValidate onSubmit={handleSubmit}>
          {formError ? (
            <div className="app-alert app-alert-error" role="alert">
              {formError}
            </div>
          ) : null}

          <div className="app-field">
            <label className="app-label" htmlFor="settings-title">
              Celebration name
            </label>
            <input
              id="settings-title"
              className={`app-input${fieldErrors.title ? ' has-error' : ''}`}
              type="text"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              maxLength={64}
              autoComplete="off"
              disabled={saving}
              aria-invalid={fieldErrors.title ? true : undefined}
            />
            {fieldErrors.title ? (
              <p className="app-error-text">{getFieldErrorMessage(fieldErrors, 'title')}</p>
            ) : null}
          </div>

          <div className="console-form-row">
            <div className="app-field">
              <label className="app-label" htmlFor="settings-occasion">
                Occasion
              </label>
              <select
                id="settings-occasion"
                className={`app-input app-select${fieldErrors.occasion ? ' has-error' : ''}`}
                value={occasion}
                onChange={(event) => setOccasion(event.target.value)}
                disabled={saving}
              >
                {occasionOptions.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
              {fieldErrors.occasion ? (
                <p className="app-error-text">{getFieldErrorMessage(fieldErrors, 'occasion')}</p>
              ) : null}
            </div>
            <div className="app-field">
              <label className="app-label" htmlFor="settings-event-date">
                Event date
              </label>
              <input
                id="settings-event-date"
                className={`app-input${fieldErrors.eventDate ? ' has-error' : ''}`}
                type="date"
                value={eventDate}
                onChange={(event) => setEventDate(event.target.value)}
                disabled={saving}
              />
              {fieldErrors.eventDate ? (
                <p className="app-error-text">{getFieldErrorMessage(fieldErrors, 'eventDate')}</p>
              ) : null}
            </div>
          </div>

          <div className="console-form-row">
            <div className="app-field">
              <label className="app-label" htmlFor="settings-budget">
                Gift budget ({currency.trim().toUpperCase() || 'INR'})
              </label>
              <input
                id="settings-budget"
                className={`app-input${fieldErrors.budgetMinor ? ' has-error' : ''}`}
                type="text"
                inputMode="decimal"
                value={budgetInput}
                onChange={(event) => setBudgetInput(event.target.value)}
                placeholder="Leave blank for no budget"
                autoComplete="off"
                disabled={saving}
              />
              {fieldErrors.budgetMinor ? (
                <p className="app-error-text">
                  {getFieldErrorMessage(fieldErrors, 'budgetMinor')}
                </p>
              ) : null}
            </div>
            <div className="app-field console-field-narrow">
              <label className="app-label" htmlFor="settings-currency">
                Currency
              </label>
              <input
                id="settings-currency"
                className={`app-input${fieldErrors.currency ? ' has-error' : ''}`}
                type="text"
                value={currency}
                onChange={(event) =>
                  setCurrency(event.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3))
                }
                maxLength={3}
                autoComplete="off"
                disabled={saving}
              />
              {fieldErrors.currency ? (
                <p className="app-error-text">{getFieldErrorMessage(fieldErrors, 'currency')}</p>
              ) : null}
            </div>
          </div>

          <div className="app-field">
            <label className="app-label" htmlFor="settings-description">
              Invitation message
            </label>
            <textarea
              id="settings-description"
              className={`app-input app-textarea${fieldErrors.description ? ' has-error' : ''}`}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              rows={3}
              maxLength={2048}
              placeholder="Optional note shown on the invitation page"
              disabled={saving}
            />
            {fieldErrors.description ? (
              <p className="app-error-text">
                {getFieldErrorMessage(fieldErrors, 'description')}
              </p>
            ) : null}
          </div>

          <div className="console-form-actions">
            <button
              type="submit"
              className="app-button app-button-primary app-button-sm"
              disabled={saving}
            >
              <Check size={15} aria-hidden="true" />
              {saving ? 'Saving…' : 'Save changes'}
            </button>
            <button
              type="button"
              className="app-button app-button-secondary app-button-sm"
              onClick={cancelEditing}
              disabled={saving}
            >
              <X size={15} aria-hidden="true" />
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <>
          <dl className="console-detail-list">
            <div>
              <dt>Occasion</dt>
              <dd>{group.occasion}</dd>
            </div>
            <div>
              <dt>Celebration type</dt>
              <dd>{formatGroupTypeLabel(group.type)}</dd>
            </div>
            <div>
              <dt>Event date</dt>
              <dd>{eventDateLabel ?? 'Not set'}</dd>
            </div>
            <div>
              <dt>Gift budget</dt>
              <dd>{budgetLabel ?? 'Not set'}</dd>
            </div>
            <div className="console-detail-wide">
              <dt>Invitation message</dt>
              <dd className={group.description ? 'console-message' : 'console-muted'}>
                {group.description ?? 'No message added.'}
              </dd>
            </div>
          </dl>
          {!canEdit ? (
            <p className="console-lock-note">
              {group.status === 'archived'
                ? 'Archived celebrations are read-only.'
                : 'Details are locked once the draw has run.'}
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}
