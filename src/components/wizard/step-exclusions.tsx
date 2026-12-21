'use client';

import { ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { MIN_SIZE_FOR_EXCLUSIONS } from '@/lib/validation/schemas';
import {
  convertExclusionDirection,
  getActiveDrawers,
  getExcludedTargets,
  getParticipantName,
  setGiverExclusions,
} from '@/lib/wizard/model';
import type { ExclusionDirection, WizardParticipant } from '@/lib/wizard/state';
import type { StepComponentProps } from './step-types';
import { StepHeading } from './step-utils';

export function StepExclusions({ draft, errors, showErrors, onPatch }: StepComponentProps) {
  const [openGiverId, setOpenGiverId] = useState<string | null>(null);
  const [selectedTargets, setSelectedTargets] = useState<string[]>([]);
  const activeDrawers = getActiveDrawers(draft);
  const exclusionsEnabled =
    draft.groupType === 'draw' && activeDrawers.length >= MIN_SIZE_FOR_EXCLUSIONS;
  const error = showErrors ? errors.exclusions : undefined;

  if (!exclusionsEnabled) {
    return (
      <div className="step-form">
        <StepHeading intro="Your group is too small for exclusions. Continue without exclusions, or add more people in the Participants step.">
          Exclusions require at least {MIN_SIZE_FOR_EXCLUSIONS} people
        </StepHeading>
      </div>
    );
  }

  function openPanel(giverId: string) {
    setOpenGiverId(giverId);
    setSelectedTargets(getExcludedTargets(draft.exclusions, giverId));
  }

  function closePanel() {
    setOpenGiverId(null);
    setSelectedTargets([]);
  }

  function savePanel(giverId: string) {
    const next = setGiverExclusions(
      draft.exclusions,
      giverId,
      selectedTargets,
      draft.exclusionDirection,
    );
    onPatch({ exclusionMode: 'manual', exclusions: next });
    closePanel();
  }

  function toggleTarget(targetId: string) {
    setSelectedTargets((current) =>
      current.includes(targetId) ? current.filter((id) => id !== targetId) : [...current, targetId],
    );
  }

  function setMode(mode: 'none' | 'manual') {
    closePanel();
    if (mode === 'none') {
      onPatch({ exclusionMode: 'none', exclusions: [] });
    } else {
      onPatch({ exclusionMode: 'manual' });
    }
  }

  function setDirection(direction: ExclusionDirection) {
    if (direction === draft.exclusionDirection) return;
    onPatch({
      exclusionDirection: direction,
      exclusions: convertExclusionDirection(draft.exclusions, direction),
    });
  }

  return (
    <div className="step-form">
      <StepHeading>Want to exclude certain draws?</StepHeading>
      <p className="step-intro">
        This prevents someone from drawing a specific name (e.g. their partner)
      </p>

      {error ? (
        <div className="form-alert" role="alert" tabIndex={-1} data-error-focus="true">
          {error}
        </div>
      ) : null}

      <fieldset className="form-fieldset">
        <legend className="wizard-sr-only">Exclusion preference</legend>
        <div className="exclusion-mode-list">
          <label className="exclusion-mode-option">
            <input
              className="wizard-sr-only"
              type="radio"
              name="exclusion-mode"
              value="none"
              checked={draft.exclusionMode === 'none'}
              onChange={() => setMode('none')}
            />
            <span>Do not set exclusions</span>
          </label>
          <label className="exclusion-mode-option">
            <input
              className="wizard-sr-only"
              type="radio"
              name="exclusion-mode"
              value="manual"
              checked={draft.exclusionMode === 'manual'}
              onChange={() => setMode('manual')}
            />
            <span>Set exclusions</span>
          </label>
        </div>
      </fieldset>

      {draft.exclusionMode === 'manual' ? (
        <>
          <fieldset className="form-fieldset direction-fieldset">
            <legend>Exclusion type</legend>
            <div className="direction-options">
              <label className="direction-option">
                <input
                  type="radio"
                  name="exclusion-direction"
                  value="mutual"
                  checked={draft.exclusionDirection === 'mutual'}
                  onChange={() => setDirection('mutual')}
                />
                <span>
                  <strong>Mutual</strong>
                  <small>Neither person can draw the other.</small>
                </span>
              </label>
              <label className="direction-option">
                <input
                  type="radio"
                  name="exclusion-direction"
                  value="one_way"
                  checked={draft.exclusionDirection === 'one_way'}
                  onChange={() => setDirection('one_way')}
                />
                <span>
                  <strong>One-way</strong>
                  <small>Only the selected giver is restricted.</small>
                </span>
              </label>
            </div>
          </fieldset>

          <div className="exclusion-member-list">
            {activeDrawers.map((giver: WizardParticipant) => {
              const giverName = giver.name.trim();
              const targets = getExcludedTargets(draft.exclusions, giver.id);
              const targetNames = targets
                .map((targetId) => getParticipantName(draft, targetId))
                .filter(Boolean);
              const isOpen = openGiverId === giver.id;
              const panelId = `exclusion-panel-${giver.id}`;
              return (
                <div className="exclusion-member" key={giver.id}>
                  <h3 className="exclusion-member-title">{giverName} won’t draw</h3>
                  <button
                    type="button"
                    className={`exclusion-member-trigger${isOpen ? ' open' : ''}`}
                    aria-expanded={isOpen}
                    aria-controls={panelId}
                    onClick={() => (isOpen ? closePanel() : openPanel(giver.id))}
                  >
                    <span className={targetNames.length > 0 ? 'selected-summary' : undefined}>
                      {targetNames.length > 0 ? targetNames.join(', ') : 'Select names to exclude'}
                    </span>
                    <ChevronRight size={18} aria-hidden="true" />
                  </button>

                  {isOpen ? (
                    <div
                      id={panelId}
                      className="exclusion-panel"
                      role="group"
                      aria-label={`${giverName} won’t draw`}
                    >
                      <h4>{giverName} won’t draw</h4>
                      <div className="exclusion-options">
                        {activeDrawers
                          .filter((candidate) => candidate.id !== giver.id)
                          .map((candidate) => {
                            const candidateName = candidate.name.trim();
                            const checkboxId = `exclude-${giver.id}-${candidate.id}`;
                            return (
                              <label className="exclusion-checkbox" key={candidate.id}>
                                <input
                                  id={checkboxId}
                                  type="checkbox"
                                  checked={selectedTargets.includes(candidate.id)}
                                  onChange={() => toggleTarget(candidate.id)}
                                />
                                <span>{candidateName}</span>
                              </label>
                            );
                          })}
                      </div>
                      <div className="exclusion-panel-actions">
                        <button type="button" className="button-secondary" onClick={closePanel}>
                          Cancel
                        </button>
                        <button
                          type="button"
                          className="button-primary"
                          onClick={() => savePanel(giver.id)}
                        >
                          Done
                        </button>
                      </div>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </>
      ) : null}
    </div>
  );
}
