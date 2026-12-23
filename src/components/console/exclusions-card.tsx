'use client';

import { Check, Plus, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import {
  ApiClientError,
  getErrorMessage,
  getFirstFieldError,
  isUnauthenticatedError,
  redirectToSignIn,
  requestJson,
} from '@/lib/api-client';
import {
  buildExclusionsPayload,
  describeFeasibilityBottleneck,
  makeDraftExclusionRule,
  normalizeManagedExcludeMode,
  toDraftExclusionRules,
  type ManagedConsoleExcludeMode,
} from '@/lib/console/exclusions';
import type {
  ConsoleExclusionDraftRule,
  ConsoleExclusionRule,
  ConsoleExclusionsSaveResponse,
  ConsoleExclusionsSnapshot,
  ConsoleGroup,
  ConsoleParticipant,
} from '@/lib/console/types';
import { formatExcludeModeLabel } from '@/lib/display';
import { MIN_SIZE_FOR_EXCLUSIONS } from '@/lib/validation/schemas';

interface ExclusionsCardProps {
  group: ConsoleGroup;
  participants: ConsoleParticipant[];
  snapshot: ConsoleExclusionsSnapshot;
  onSaved: (snapshot: ConsoleExclusionsSnapshot) => void;
  onRefreshGroup: () => Promise<void> | void;
}

export function ExclusionsCard({
  group,
  participants,
  snapshot,
  onSaved,
  onRefreshGroup,
}: ExclusionsCardProps) {
  const [mode, setMode] = useState<ManagedConsoleExcludeMode>(() =>
    normalizeManagedExcludeMode(snapshot.excludeMode),
  );
  const [rules, setRules] = useState<ConsoleExclusionDraftRule[]>(() =>
    toDraftExclusionRules(snapshot.rules),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failureDetail, setFailureDetail] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const keyCounterRef = useRef(0);

  const activeDrawers = participants.filter((participant) => participant.participatesInDraw);
  const exclusionsSupported = activeDrawers.length >= MIN_SIZE_FOR_EXCLUSIONS;
  const canEditGroup = group.status === 'draft' || group.status === 'open';
  const editable = group.type === 'draw' && canEditGroup && exclusionsSupported;

  const nameById = new Map(
    participants.map((participant) => [participant.id.toLowerCase(), participant.name]),
  );
  function participantName(id: string): string {
    return nameById.get(id.toLowerCase()) ?? 'Unknown participant';
  }

  function formatRuleText(rule: Pick<ConsoleExclusionRule, 'giverId' | 'excludedId' | 'direction'>) {
    const giver = participantName(rule.giverId);
    const excluded = participantName(rule.excludedId);
    return rule.direction === 'one_way'
      ? `${giver} cannot draw ${excluded}`
      : `${giver} and ${excluded} cannot draw each other`;
  }

  function nextRuleKey(): string {
    keyCounterRef.current += 1;
    return `draft-${keyCounterRef.current}`;
  }

  function addRule() {
    setRules((current) => [...current, makeDraftExclusionRule(nextRuleKey())]);
    setSuccess(null);
  }

  function updateRule(key: string, patch: Partial<ConsoleExclusionRule>) {
    setRules((current) =>
      current.map((rule) => (rule.key === key ? { ...rule, ...patch } : rule)),
    );
    setSuccess(null);
  }

  function removeRule(key: string) {
    setRules((current) => current.filter((rule) => rule.key !== key));
    setSuccess(null);
  }

  function renderOptions(currentId: string) {
    const options = activeDrawers.map((participant) => (
      <option key={participant.id} value={participant.id}>
        {participant.name}
      </option>
    ));
    if (
      currentId &&
      !activeDrawers.some((participant) => participant.id.toLowerCase() === currentId.toLowerCase())
    ) {
      options.push(
        <option key={`inactive-${currentId}`} value={currentId}>
          {participantName(currentId)} (not currently drawing)
        </option>,
      );
    }
    return options;
  }

  async function handleSave(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setError(null);
    setFailureDetail(null);
    setSuccess(null);

    const built = buildExclusionsPayload(mode, rules);
    if (!built.ok) {
      setError(built.message);
      return;
    }

    setSaving(true);
    try {
      const data = await requestJson<ConsoleExclusionsSaveResponse>(
        `/api/groups/${encodeURIComponent(group.id)}/exclusions`,
        { method: 'PUT', body: JSON.stringify(built.payload) },
      );
      setMode(normalizeManagedExcludeMode(built.payload.excludeMode));
      setRules(toDraftExclusionRules(data.rules));
      onSaved({ excludeMode: built.payload.excludeMode, rules: data.rules });
      setSuccess('Exclusions saved.');
    } catch (err) {
      if (isUnauthenticatedError(err)) {
        redirectToSignIn(`/groups/${group.id}`);
        return;
      }
      if (err instanceof ApiClientError) {
        if (err.info.feasible === false) {
          setError(
            err.info.reason ??
              err.info.message ??
              'These exclusions make a fair draw impossible.',
          );
          setFailureDetail(describeFeasibilityBottleneck(err.info.bottleneck, participants));
        } else {
          const fieldMessage = getFirstFieldError(err.info.fieldErrors);
          setError(fieldMessage ?? getErrorMessage(err));
        }
        if (err.info.status === 409) void onRefreshGroup();
      } else {
        setError('We could not save the exclusions. Please try again.');
      }
    } finally {
      setSaving(false);
    }
  }

  const readOnlyNote = !canEditGroup
    ? group.status === 'archived'
      ? 'Archived celebrations are read-only.'
      : 'Exclusions are locked once the draw has run.'
    : `Exclusion rules require at least ${MIN_SIZE_FOR_EXCLUSIONS} participants drawing names. You currently have ${activeDrawers.length}.`;

  return (
    <section className="console-card" aria-labelledby="console-exclusions-heading">
      <div className="console-card-head">
        <div>
          <h2 id="console-exclusions-heading">Exclusions</h2>
          <p>Rules that prevent certain participants from drawing each other.</p>
        </div>
        <span className="count-pill">{snapshot.rules.length} saved</span>
      </div>

      {success ? (
        <div className="app-alert app-alert-success" role="status">
          <Check size={16} aria-hidden="true" />
          <span>{success}</span>
        </div>
      ) : null}

      {error ? (
        <div className="app-alert app-alert-error" role="alert">
          <div>
            <p>{error}</p>
            {failureDetail ? <p className="console-error-detail">{failureDetail}</p> : null}
          </div>
        </div>
      ) : null}

      {group.type !== 'draw' ? (
        <p className="console-muted">
          Wish-list-only celebrations do not use draw exclusions.
        </p>
      ) : editable ? (
        <form className="console-form" noValidate onSubmit={handleSave}>
          <fieldset className="console-fieldset">
            <legend className="app-label">Exclusion mode</legend>
            <label className="app-checkbox">
              <input
                type="radio"
                name={`exclude-mode-${group.id}`}
                checked={mode === 'none'}
                onChange={() => setMode('none')}
                disabled={saving}
              />
              <span>No exclusions</span>
            </label>
            <label className="app-checkbox">
              <input
                type="radio"
                name={`exclude-mode-${group.id}`}
                checked={mode === 'manual'}
                onChange={() => setMode('manual')}
                disabled={saving}
              />
              <span>Manual exclusions</span>
            </label>
          </fieldset>

          {mode === 'manual' ? (
            <div className="exclusions-editor">
              <p className="app-hint">
                Rules apply only to participants who are drawing names. A mutual rule blocks both
                directions; a one-way rule blocks only the giver from drawing the chosen
                participant.
              </p>
              {rules.length === 0 ? (
                <p className="console-muted">
                  No manual exclusion rules yet. Use Add rule to create one.
                </p>
              ) : (
                <ul className="exclusion-rule-list">
                  {rules.map((rule, index) => (
                    <li className="exclusion-rule" key={rule.key}>
                      <div className="exclusion-rule-fields">
                        <div className="app-field">
                          <label
                            className="app-label"
                            htmlFor={`exclusion-giver-${rule.key}`}
                          >
                            Giver
                          </label>
                          <select
                            id={`exclusion-giver-${rule.key}`}
                            className="app-input app-select"
                            value={rule.giverId}
                            onChange={(event) =>
                              updateRule(rule.key, { giverId: event.target.value })
                            }
                            disabled={saving}
                          >
                            <option value="">Choose participant</option>
                            {renderOptions(rule.giverId)}
                          </select>
                        </div>
                        <div className="app-field">
                          <label
                            className="app-label"
                            htmlFor={`exclusion-direction-${rule.key}`}
                          >
                            Rule type
                          </label>
                          <select
                            id={`exclusion-direction-${rule.key}`}
                            className="app-input app-select"
                            value={rule.direction}
                            onChange={(event) =>
                              updateRule(rule.key, {
                                direction:
                                  event.target.value === 'one_way' ? 'one_way' : 'mutual',
                              })
                            }
                            disabled={saving}
                          >
                            <option value="mutual">Mutual — neither can draw the other</option>
                            <option value="one_way">
                              One-way — giver cannot draw this participant
                            </option>
                          </select>
                        </div>
                        <div className="app-field">
                          <label
                            className="app-label"
                            htmlFor={`exclusion-excluded-${rule.key}`}
                          >
                            Cannot draw
                          </label>
                          <select
                            id={`exclusion-excluded-${rule.key}`}
                            className="app-input app-select"
                            value={rule.excludedId}
                            onChange={(event) =>
                              updateRule(rule.key, { excludedId: event.target.value })
                            }
                            disabled={saving}
                          >
                            <option value="">Choose participant</option>
                            {renderOptions(rule.excludedId)}
                          </select>
                        </div>
                        <button
                          type="button"
                          className="app-button app-button-ghost app-button-sm exclusion-remove"
                          onClick={() => removeRule(rule.key)}
                          disabled={saving}
                          aria-label={`Remove exclusion rule ${index + 1}`}
                        >
                          <Trash2 size={14} aria-hidden="true" />
                          Remove
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              <div className="console-card-action">
                <button
                  type="button"
                  className="app-button app-button-secondary app-button-sm"
                  onClick={addRule}
                  disabled={saving}
                >
                  <Plus size={14} aria-hidden="true" />
                  Add rule
                </button>
              </div>
            </div>
          ) : (
            <p className="console-muted">
              No exclusions will be applied when the draw runs.
            </p>
          )}

          <div className="console-form-actions">
            <button
              type="submit"
              className="app-button app-button-primary app-button-sm"
              disabled={saving}
            >
              <Check size={14} aria-hidden="true" />
              {saving ? 'Saving exclusions…' : 'Save exclusions'}
            </button>
          </div>
        </form>
      ) : (
        <div className="exclusions-readonly">
          <p className="console-lock-note">{readOnlyNote}</p>
          <dl className="console-detail-list">
            <div>
              <dt>Exclusion mode</dt>
              <dd>{formatExcludeModeLabel(snapshot.excludeMode)}</dd>
            </div>
          </dl>
          {snapshot.rules.length === 0 ? (
            <p className="console-muted">No exclusion rules are set.</p>
          ) : (
            <ul className="exclusion-summary-list">
              {snapshot.rules.map((rule, index) => (
                <li key={`${rule.giverId}-${rule.excludedId}-${rule.direction}-${index}`}>
                  {formatRuleText(rule)}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
