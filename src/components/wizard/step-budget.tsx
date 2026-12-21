'use client';

import { Pencil } from 'lucide-react';
import { useState } from 'react';
import {
  formatInrMinor,
  getMaxBudgetForOccasion,
  getSuggestedBudgets,
  minorToRupeesInput,
  parseRupeesToMinor,
} from '@/lib/wizard/catalog';
import type { StepComponentProps } from './step-types';
import { FieldError, StepHeading } from './step-utils';

export function StepBudget({ draft, errors, showErrors, onPatch }: StepComponentProps) {
  const suggestions = getSuggestedBudgets(draft.occasion);
  const maxBudget = getMaxBudgetForOccasion(draft.occasion);
  const [customSelected, setCustomSelected] = useState(
    () => draft.budgetMinor !== null && !suggestions.includes(draft.budgetMinor),
  );
  const [customInput, setCustomInput] = useState(() =>
    draft.budgetMinor !== null && !suggestions.includes(draft.budgetMinor)
      ? minorToRupeesInput(draft.budgetMinor)
      : '',
  );
  const error = showErrors ? errors.budget : undefined;

  function choosePreset(amount: number) {
    setCustomSelected(false);
    setCustomInput('');
    onPatch({ budgetMinor: amount });
  }

  function chooseOther() {
    setCustomSelected(true);
    if (draft.budgetMinor === null) {
      setCustomInput('');
    } else {
      setCustomInput(minorToRupeesInput(draft.budgetMinor));
    }
  }

  function updateCustomInput(raw: string) {
    const cleaned = raw.replace(/[^\d.]/g, '').slice(0, 12);
    setCustomInput(cleaned);
    const parsed = parseRupeesToMinor(cleaned);
    onPatch({ budgetMinor: cleaned.trim() === '' || parsed === null ? null : parsed });
  }

  return (
    <div className="step-form">
      <StepHeading>How much should people spend?</StepHeading>

      <fieldset className="form-fieldset" aria-describedby={error ? 'budget-error' : undefined}>
        <legend className="wizard-sr-only">Gift budget</legend>
        <div className="budget-grid">
          {suggestions.map((amount) => {
            const isSelected = !customSelected && draft.budgetMinor === amount;
            return (
              <label
                className={`option-card budget-option${isSelected ? ' selected' : ''}`}
                key={amount}
              >
                <input
                  className="wizard-sr-only"
                  type="radio"
                  name="budget"
                  value={amount}
                  checked={isSelected}
                  onChange={() => choosePreset(amount)}
                />
                <span>{formatInrMinor(amount)}</span>
              </label>
            );
          })}

          <label
            className={`option-card budget-option other-budget-option${customSelected ? ' selected' : ''}`}
          >
            <input
              className="wizard-sr-only"
              type="radio"
              name="budget"
              value="other"
              checked={customSelected}
              onChange={chooseOther}
            />
            <span>
              Other <Pencil size={15} aria-hidden="true" />
            </span>
          </label>
        </div>
      </fieldset>

      {customSelected ? (
        <div className="form-field custom-budget-field">
          <label className="field-label" htmlFor="custom-budget">
            Gift amount
          </label>
          <div className="currency-input">
            <span className="currency-prefix" aria-hidden="true">
              ₹
            </span>
            <input
              id="custom-budget"
              className={`text-input${error ? ' has-error' : ''}`}
              type="text"
              name="custom-budget"
              value={customInput}
              onChange={(event) => updateCustomInput(event.target.value)}
              placeholder="Enter a gift amount..."
              inputMode="decimal"
              autoComplete="off"
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? 'budget-error' : 'budget-hint'}
            />
          </div>
          <p id="budget-hint" className="field-hint">
            Up to {formatInrMinor(maxBudget)} per person.
          </p>
        </div>
      ) : null}

      <FieldError id="budget-error" message={error} />
    </div>
  );
}
