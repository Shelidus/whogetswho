'use client';

import { Archive, Check, X } from 'lucide-react';
import { useRef, useState } from 'react';
import {
  ApiClientError,
  getErrorMessage,
  isUnauthenticatedError,
  redirectToSignIn,
  requestJson,
} from '@/lib/api-client';
import type { ConsoleArchiveResponse, ConsoleGroup } from '@/lib/console/types';

interface ArchiveCardProps {
  group: ConsoleGroup;
  onArchived: () => Promise<void> | void;
}

export function ArchiveCard({ group, onArchived }: ArchiveCardProps) {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const archived = group.status === 'archived';

  function cancelConfirmation() {
    if (busy) return;
    setConfirming(false);
    requestAnimationFrame(() => triggerRef.current?.focus());
  }

  async function handleArchive() {
    if (busy || archived) return;
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      const data = await requestJson<ConsoleArchiveResponse>(
        `/api/groups/${encodeURIComponent(group.id)}/archive`,
        { method: 'POST', body: JSON.stringify({}) },
      );
      setConfirming(false);
      await onArchived();
      setSuccess(
        data.alreadyArchived
          ? 'This celebration was already archived.'
          : 'Celebration archived. It is now read-only.',
      );
    } catch (err) {
      if (isUnauthenticatedError(err)) {
        redirectToSignIn(`/groups/${group.id}`);
        return;
      }
      if (err instanceof ApiClientError) {
        setError(getErrorMessage(err));
      } else {
        setError('We could not archive this celebration. Please try again.');
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="console-card console-card-quiet" aria-labelledby="console-archive-heading">
      <div className="console-card-head">
        <div>
          <h2 id="console-archive-heading">Archive</h2>
          <p>
            {archived
              ? 'This celebration is archived and read-only.'
              : 'Archiving makes the celebration read-only and cannot be undone.'}
          </p>
        </div>
        {!archived && !confirming ? (
          <button
            ref={triggerRef}
            type="button"
            className="app-button app-button-secondary app-button-sm"
            onClick={() => {
              setConfirming(true);
              setError(null);
              setSuccess(null);
            }}
          >
            <Archive size={14} aria-hidden="true" />
            Archive
          </button>
        ) : null}
      </div>

      {success ? (
        <div className="app-alert app-alert-success" role="status">
          <Check size={16} aria-hidden="true" />
          <span>{success}</span>
        </div>
      ) : null}

      {error ? (
        <div className="app-alert app-alert-error" role="alert">
          {error}
        </div>
      ) : null}

      {!archived && confirming ? (
        <div
          className="console-confirm console-confirm-danger"
          role="group"
          aria-label={`Confirm archiving ${group.title}`}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault();
              cancelConfirmation();
            }
          }}
        >
          <p>
            Archive <strong>{group.title}</strong>? The roster, exclusions, and draw become
            read-only, and you will no longer be able to create new invitation links, send
            invitation emails, or run a draw.
          </p>
          <div className="console-form-actions">
            <button
              type="button"
              className="app-button app-button-danger app-button-sm"
              onClick={handleArchive}
              disabled={busy}
            >
              <Archive size={14} aria-hidden="true" />
              {busy ? 'Archiving…' : 'Confirm archive'}
            </button>
            <button
              type="button"
              className="app-button app-button-secondary app-button-sm"
              onClick={cancelConfirmation}
              disabled={busy}
            >
              <X size={14} aria-hidden="true" />
              Cancel
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
