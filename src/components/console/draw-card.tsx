'use client';

import { Check, ShieldCheck, Shuffle, X } from 'lucide-react';
import { useRef, useState } from 'react';
import {
  ApiClientError,
  getErrorMessage,
  isUnauthenticatedError,
  redirectToSignIn,
  requestJson,
} from '@/lib/api-client';
import { countActiveDrawers, describeFeasibilityBottleneck } from '@/lib/console/exclusions';
import type {
  ConsoleDrawResponse,
  ConsoleGroup,
  ConsoleParticipant,
  ConsoleRedrawResponse,
} from '@/lib/console/types';
import { formatDateTimeLabel } from '@/lib/display';
import { MIN_GROUP_SIZE } from '@/lib/validation/schemas';

interface DrawCardProps {
  group: ConsoleGroup;
  participants: ConsoleParticipant[];
  onChanged: () => Promise<void> | void;
}

type ConfirmMode = 'draw' | 'redraw';

export function DrawCard({ group, participants, onChanged }: DrawCardProps) {
  const drawTriggerRef = useRef<HTMLButtonElement | null>(null);
  const redrawTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [confirming, setConfirming] = useState<ConfirmMode | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failureDetail, setFailureDetail] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const activeDrawers = countActiveDrawers(participants);
  const drawnAtLabel = formatDateTimeLabel(group.drawnAt);
  const isDrawn = group.status === 'drawn';
  const isEditableStage = group.status === 'draft' || group.status === 'open';
  const canRunDraw = group.type === 'draw' && isEditableStage && activeDrawers >= MIN_GROUP_SIZE;
  const canRedraw = group.type === 'draw' && isDrawn;

  async function runDraw() {
    if (busy) return;
    setBusy(true);
    setError(null);
    setFailureDetail(null);
    setSuccess(null);
    try {
      const data = await requestJson<ConsoleDrawResponse>(
        `/api/groups/${encodeURIComponent(group.id)}/draw`,
        { method: 'POST', body: JSON.stringify({}) },
      );
      setConfirming(null);
      setSuccess(
        `Draw complete for ${data.count} ${
          data.count === 1 ? 'participant' : 'participants'
        }. Assignments stay private and are never shown on organiser screens.`,
      );
      await onChanged();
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
              'A fair draw is not possible with the current settings.',
          );
          setFailureDetail(describeFeasibilityBottleneck(err.info.bottleneck, participants));
        } else {
          setError(getErrorMessage(err));
        }
        if (err.info.status === 409) void onChanged();
      } else {
        setError('The draw could not be completed. Please try again.');
      }
    } finally {
      setBusy(false);
    }
  }

  async function runRedraw() {
    if (busy) return;
    setBusy(true);
    setError(null);
    setFailureDetail(null);
    setSuccess(null);
    try {
      const data = await requestJson<ConsoleRedrawResponse>(
        `/api/groups/${encodeURIComponent(group.id)}/redraw`,
        { method: 'POST', body: JSON.stringify({ confirmReset: true }) },
      );
      setConfirming(null);
      setSuccess(
        `Redraw complete (round ${data.drawRound}). Every assignment was replaced and reveal status was reset for all participants.`,
      );
      await onChanged();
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
              'A fair redraw is not possible with the current settings.',
          );
          setFailureDetail(describeFeasibilityBottleneck(err.info.bottleneck, participants));
        } else {
          setError(getErrorMessage(err));
        }
        if (err.info.status === 409) void onChanged();
      } else {
        setError('The redraw could not be completed. Please try again.');
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="console-card" aria-labelledby="console-draw-heading">
      <div className="console-card-head">
        <div>
          <h2 id="console-draw-heading">Draw</h2>
          <p>Run or reset the private assignment draw for this celebration.</p>
        </div>
        <span className="privacy-pill">
          <ShieldCheck size={14} aria-hidden="true" />
          Assignments stay private
        </span>
      </div>

      {group.type !== 'draw' ? (
        <p className="console-muted">
          Wish-list-only celebrations do not have a draw. Participants can still accept their
          invitations.
        </p>
      ) : (
        <>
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

          {group.status === 'archived' ? (
            <div className="console-draw-status">
              <p>
                {drawnAtLabel
                  ? `This celebration was drawn on ${drawnAtLabel}.`
                  : 'This celebration was archived before a draw was run.'}
              </p>
              <p className="console-lock-note">Archived celebrations cannot be drawn or redrawn.</p>
            </div>
          ) : isDrawn ? (
            <div className="console-draw-status">
              <p>
                <strong>Draw completed</strong>
                {drawnAtLabel ? ` on ${drawnAtLabel}` : ''}. Secret assignments exist, but they are
                never shown on organiser screens.
              </p>
              {canRedraw && confirming !== 'redraw' ? (
                <button
                  ref={redrawTriggerRef}
                  type="button"
                  className="app-button app-button-secondary app-button-sm"
                  onClick={() => {
                    setConfirming('redraw');
                    setError(null);
                    setFailureDetail(null);
                    setSuccess(null);
                  }}
                >
                  <Shuffle size={14} aria-hidden="true" />
                  Redraw names
                </button>
              ) : null}
              {confirming === 'redraw' ? (
                <div
                  className="console-confirm console-confirm-warning"
                  role="group"
                  aria-label="Confirm redrawing names"
                  onKeyDown={(event) => {
                    if (event.key === 'Escape' && !busy) {
                      event.preventDefault();
                      setConfirming(null);
                      requestAnimationFrame(() => redrawTriggerRef.current?.focus());
                    }
                  }}
                >
                  <p>
                    Redraw for all active participants? This replaces every current assignment and
                    resets the reveal status for all participants. It cannot be undone.
                  </p>
                  <div className="console-form-actions">
                    <button
                      type="button"
                      className="app-button app-button-primary app-button-sm"
                      onClick={runRedraw}
                      disabled={busy}
                    >
                      <Shuffle size={14} aria-hidden="true" />
                      {busy ? 'Redrawing…' : 'Confirm redraw'}
                    </button>
                    <button
                      type="button"
                      className="app-button app-button-secondary app-button-sm"
                      onClick={() => {
                        setConfirming(null);
                        requestAnimationFrame(() => redrawTriggerRef.current?.focus());
                      }}
                      disabled={busy}
                    >
                      <X size={14} aria-hidden="true" />
                      Cancel
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          ) : (
            <div className="console-draw-status">
              <p>
                {activeDrawers} of {participants.length}{' '}
                {participants.length === 1 ? 'participant is' : 'participants are'} drawing a name.
                At least {MIN_GROUP_SIZE} active drawing participants are required.
              </p>
              {activeDrawers < MIN_GROUP_SIZE ? (
                <p className="console-lock-note">
                  Add or enable at least {MIN_GROUP_SIZE} participants who are drawing names before
                  running the draw.
                </p>
              ) : null}
              {confirming !== 'draw' ? (
                <button
                  ref={drawTriggerRef}
                  type="button"
                  className="app-button app-button-primary app-button-sm"
                  onClick={() => {
                    setConfirming('draw');
                    setError(null);
                    setFailureDetail(null);
                    setSuccess(null);
                  }}
                  disabled={!canRunDraw}
                >
                  <Shuffle size={14} aria-hidden="true" />
                  Run the draw
                </button>
              ) : null}
              {confirming === 'draw' ? (
                <div
                  className="console-confirm console-confirm-warning"
                  role="group"
                  aria-label="Confirm running the draw"
                  onKeyDown={(event) => {
                    if (event.key === 'Escape' && !busy) {
                      event.preventDefault();
                      setConfirming(null);
                      requestAnimationFrame(() => drawTriggerRef.current?.focus());
                    }
                  }}
                >
                  <p>
                    Run the draw for {activeDrawers} participants? Secret assignments will be
                    created and never shown here. You can only replace them with a confirmed redraw.
                  </p>
                  <div className="console-form-actions">
                    <button
                      type="button"
                      className="app-button app-button-primary app-button-sm"
                      onClick={runDraw}
                      disabled={busy || !canRunDraw}
                    >
                      <Shuffle size={14} aria-hidden="true" />
                      {busy ? 'Running draw…' : 'Confirm draw'}
                    </button>
                    <button
                      type="button"
                      className="app-button app-button-secondary app-button-sm"
                      onClick={() => {
                        setConfirming(null);
                        requestAnimationFrame(() => drawTriggerRef.current?.focus());
                      }}
                      disabled={busy}
                    >
                      <X size={14} aria-hidden="true" />
                      Cancel
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          )}
        </>
      )}
    </section>
  );
}
