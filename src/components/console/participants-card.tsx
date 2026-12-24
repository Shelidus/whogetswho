'use client';

import { Check, Mail, Pencil, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { useRef, useState } from 'react';
import {
  ApiClientError,
  getErrorMessage,
  getFieldErrorMessage,
  isUnauthenticatedError,
  redirectToSignIn,
  requestJson,
} from '@/lib/api-client';
import type {
  ConsoleCreateParticipantResponse,
  ConsoleGroup,
  ConsoleInviteUrlResponse,
  ConsoleParticipant,
  ConsoleSendInviteResponse,
} from '@/lib/console/types';
import { formatInviteStatusLabel } from '@/lib/display';
import { emailSchema, participantNameSchema } from '@/lib/validation/schemas';

interface ParticipantsCardProps {
  group: ConsoleGroup;
  participants: ConsoleParticipant[];
  onCreated: (participant: ConsoleParticipant, inviteUrl: string) => void;
  onUpdated: (participant: ConsoleParticipant) => void;
  onRemoved: (participantId: string) => void;
  onLinkIssued: (participantId: string, inviteUrl: string) => void;
  onLinkCleared: (participantId: string) => void;
  onRefreshGroup: () => Promise<void> | void;
}

interface Feedback {
  tone: 'success' | 'error';
  message: string;
}

type ConfirmAction = 'rotate' | 'send' | 'remove';

interface ConfirmState {
  action: ConfirmAction;
  participantId: string;
}

interface PendingAction {
  action: ConfirmAction;
  participantId: string;
}

interface ParticipantUpdateResponse {
  participant: ConsoleParticipant;
}

export function ParticipantsCard({
  group,
  participants,
  onCreated,
  onUpdated,
  onRemoved,
  onLinkIssued,
  onLinkCleared,
  onRefreshGroup,
}: ParticipantsCardProps) {
  const confirmTriggerRefs = useRef<Map<string, HTMLButtonElement | null>>(new Map());
  const canEditRoster = group.status === 'draft' || group.status === 'open';
  const canManageLinks = group.status !== 'archived';

  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);

  const [showAdd, setShowAdd] = useState(false);
  const [addName, setAddName] = useState('');
  const [addEmail, setAddEmail] = useState('');
  const [addDraws, setAddDraws] = useState(true);
  const [addBusy, setAddBusy] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [addFieldErrors, setAddFieldErrors] = useState<Record<string, string[]>>({});

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editDraws, setEditDraws] = useState(true);
  const [editRemoveEmail, setEditRemoveEmail] = useState(false);
  const [editBusy, setEditBusy] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [editFieldErrors, setEditFieldErrors] = useState<Record<string, string[]>>({});

  function handleStandardError(
    error: unknown,
    setMessage: (message: string | null) => void,
    setFields?: (fields: Record<string, string[]>) => void,
  ) {
    if (isUnauthenticatedError(error)) {
      redirectToSignIn(`/groups/${group.id}`);
      return;
    }
    if (error instanceof ApiClientError) {
      if (setFields) setFields(error.info.fieldErrors ?? {});
      if (error.info.status === 409) void onRefreshGroup();
      setMessage(getErrorMessage(error));
      return;
    }
    setMessage('The request could not be completed. Please try again.');
  }

  function openAddForm() {
    setShowAdd(true);
    setAddName('');
    setAddEmail('');
    setAddDraws(true);
    setAddError(null);
    setAddFieldErrors({});
    setFeedback(null);
    setConfirm(null);
  }

  function closeAddForm() {
    setShowAdd(false);
    setAddError(null);
    setAddFieldErrors({});
  }

  async function handleAdd(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (addBusy) return;
    setAddError(null);
    setAddFieldErrors({});
    setFeedback(null);

    const nextErrors: Record<string, string[]> = {};
    const parsedName = participantNameSchema.safeParse(addName);
    if (!parsedName.success) {
      nextErrors.name = [parsedName.error.issues[0]?.message ?? 'Enter a name.'];
    }
    let emailValue: string | null = null;
    if (addEmail.trim().length > 0) {
      const parsedEmail = emailSchema.safeParse(addEmail);
      if (!parsedEmail.success) {
        nextErrors.email = [parsedEmail.error.issues[0]?.message ?? 'Enter a valid email address.'];
      } else {
        emailValue = parsedEmail.data;
      }
    }
    if (Object.keys(nextErrors).length > 0 || !parsedName.success) {
      setAddFieldErrors(nextErrors);
      return;
    }

    setAddBusy(true);
    try {
      const data = await requestJson<ConsoleCreateParticipantResponse>(
        `/api/groups/${encodeURIComponent(group.id)}/participants`,
        {
          method: 'POST',
          body: JSON.stringify({
            name: parsedName.data,
            email: emailValue,
            participatesInDraw: addDraws,
          }),
        },
      );
      onCreated(data.participant, data.inviteUrl);
      setShowAdd(false);
      setAddName('');
      setAddEmail('');
      setAddDraws(true);
      setFeedback({
        tone: 'success',
        message: `${data.participant.name} was added. Their one-time invitation link is ready in the One-time invitation links panel.`,
      });
    } catch (error) {
      handleStandardError(error, setAddError, setAddFieldErrors);
    } finally {
      setAddBusy(false);
    }
  }

  function startEdit(participant: ConsoleParticipant) {
    setEditingId(participant.id);
    setEditName(participant.name);
    setEditEmail('');
    setEditDraws(participant.participatesInDraw);
    setEditRemoveEmail(false);
    setEditError(null);
    setEditFieldErrors({});
    setConfirm(null);
    setFeedback(null);
  }

  function cancelEdit() {
    setEditingId(null);
    setEditError(null);
    setEditFieldErrors({});
  }

  async function handleEdit(
    event: React.FormEvent<HTMLFormElement>,
    participant: ConsoleParticipant,
  ) {
    event.preventDefault();
    if (editBusy) return;
    setEditError(null);
    setEditFieldErrors({});
    setFeedback(null);

    const nextErrors: Record<string, string[]> = {};
    const parsedName = participantNameSchema.safeParse(editName);
    if (!parsedName.success) {
      nextErrors.name = [parsedName.error.issues[0]?.message ?? 'Enter a name.'];
    }
    let emailValue: string | null | undefined;
    if (editRemoveEmail) {
      emailValue = null;
    } else if (editEmail.trim().length > 0) {
      const parsedEmail = emailSchema.safeParse(editEmail);
      if (!parsedEmail.success) {
        nextErrors.email = [parsedEmail.error.issues[0]?.message ?? 'Enter a valid email address.'];
      } else {
        emailValue = parsedEmail.data;
      }
    }
    if (Object.keys(nextErrors).length > 0 || !parsedName.success) {
      setEditFieldErrors(nextErrors);
      return;
    }

    const payload: { name: string; participatesInDraw: boolean; email?: string | null } = {
      name: parsedName.data,
      participatesInDraw: editDraws,
    };
    if (emailValue !== undefined) payload.email = emailValue;

    setEditBusy(true);
    try {
      const data = await requestJson<ParticipantUpdateResponse>(
        `/api/groups/${encodeURIComponent(group.id)}/participants/${encodeURIComponent(participant.id)}`,
        { method: 'PATCH', body: JSON.stringify(payload) },
      );
      onUpdated(data.participant);
      setEditingId(null);
      setFeedback({ tone: 'success', message: `${data.participant.name} was updated.` });
    } catch (error) {
      handleStandardError(error, setEditError, setEditFieldErrors);
    } finally {
      setEditBusy(false);
    }
  }

  async function handleConfirm(participant: ConsoleParticipant) {
    if (!confirm || pendingAction) return;
    const action = confirm.action;
    setFeedback(null);
    setPendingAction({ action, participantId: participant.id });

    try {
      if (action === 'rotate') {
        const data = await requestJson<ConsoleInviteUrlResponse>(
          `/api/groups/${encodeURIComponent(group.id)}/participants/${encodeURIComponent(participant.id)}/rotate-token`,
          { method: 'POST', body: JSON.stringify({}) },
        );
        onLinkIssued(participant.id, data.inviteUrl);
        setConfirm(null);
        setFeedback({
          tone: 'success',
          message: `New link created for ${participant.name}. Their previous link no longer works; the new link is in the One-time invitation links panel.`,
        });
      } else if (action === 'remove') {
        await requestJson<null>(
          `/api/groups/${encodeURIComponent(group.id)}/participants/${encodeURIComponent(participant.id)}`,
          { method: 'DELETE' },
        );
        setConfirm(null);
        if (editingId === participant.id) setEditingId(null);
        onRemoved(participant.id);
        setFeedback({ tone: 'success', message: `${participant.name} was removed.` });
      } else {
        try {
          await requestJson<ConsoleSendInviteResponse>(
            `/api/groups/${encodeURIComponent(group.id)}/participants/${encodeURIComponent(participant.id)}/send-invite`,
            { method: 'POST', body: JSON.stringify({}) },
          );
          onLinkCleared(participant.id);
          setConfirm(null);
          setFeedback({
            tone: 'success',
            message: `Invitation email sent to ${participant.name}. Any earlier link for them has been replaced and no longer works.`,
          });
        } catch (error) {
          if (isUnauthenticatedError(error)) {
            redirectToSignIn(`/groups/${group.id}`);
            return;
          }
          if (error instanceof ApiClientError) {
            if (error.info.linkReplaced) {
              onLinkCleared(participant.id);
              setConfirm(null);
              setFeedback({
                tone: 'error',
                message: `Email not sent. ${getErrorMessage(error)}`,
              });
              return;
            }
            if (error.info.status === 409) void onRefreshGroup();
            setConfirm(null);
            setFeedback({ tone: 'error', message: getErrorMessage(error) });
            return;
          }
          setConfirm(null);
          setFeedback({
            tone: 'error',
            message: 'We could not send the invitation email. Please try again.',
          });
        }
      }
    } catch (error) {
      if (isUnauthenticatedError(error)) {
        redirectToSignIn(`/groups/${group.id}`);
        return;
      }
      if (error instanceof ApiClientError) {
        if (error.info.status === 409) void onRefreshGroup();
        setConfirm(null);
        setFeedback({ tone: 'error', message: getErrorMessage(error) });
      } else {
        setConfirm(null);
        setFeedback({
          tone: 'error',
          message: 'The request could not be completed. Please try again.',
        });
      }
    } finally {
      setPendingAction(null);
    }
  }

  function cancelConfirm(participantId: string, action: 'rotate' | 'send' | 'remove') {
    setConfirm(null);
    const key = `${participantId}:${action}`;
    requestAnimationFrame(() => confirmTriggerRefs.current.get(key)?.focus());
  }

  function renderConfirm(participant: ConsoleParticipant) {
    if (!confirm || confirm.participantId !== participant.id) return null;
    const isPending =
      pendingAction?.participantId === participant.id && pendingAction.action === confirm.action;

    if (confirm.action === 'rotate') {
      return (
        <div
          className="console-confirm console-confirm-warning"
          role="group"
          aria-label={`Confirm creating a new link for ${participant.name}`}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && !isPending) {
              event.preventDefault();
              cancelConfirm(participant.id, 'rotate');
            }
          }}
        >
          <p>
            Create a new invitation link for <strong>{participant.name}</strong>? Their previous
            link stops working immediately. The new link is shown only in this tab&apos;s memory.
          </p>
          <div className="console-form-actions">
            <button
              type="button"
              className="app-button app-button-primary app-button-sm"
              onClick={() => void handleConfirm(participant)}
              disabled={isPending}
            >
              <RefreshCw size={14} aria-hidden="true" />
              {isPending ? 'Creating…' : 'Create new link'}
            </button>
            <button
              type="button"
              className="app-button app-button-secondary app-button-sm"
              onClick={() => cancelConfirm(participant.id, 'rotate')}
              disabled={isPending}
            >
              <X size={14} aria-hidden="true" />
              Cancel
            </button>
          </div>
        </div>
      );
    }

    if (confirm.action === 'send') {
      return (
        <div
          className="console-confirm console-confirm-warning"
          role="group"
          aria-label={`Confirm sending invitation email to ${participant.name}`}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && !isPending) {
              event.preventDefault();
              cancelConfirm(participant.id, 'send');
            }
          }}
        >
          <p>
            Send an invitation email to <strong>{participant.name}</strong>? This creates a
            brand-new private link and emails it. Their previous link stops working immediately,
            even if the email fails. Emails are never retried automatically.
          </p>
          <div className="console-form-actions">
            <button
              type="button"
              className="app-button app-button-primary app-button-sm"
              onClick={() => void handleConfirm(participant)}
              disabled={isPending}
            >
              <Mail size={14} aria-hidden="true" />
              {isPending ? 'Sending…' : 'Send invitation email'}
            </button>
            <button
              type="button"
              className="app-button app-button-secondary app-button-sm"
              onClick={() => cancelConfirm(participant.id, 'send')}
              disabled={isPending}
            >
              <X size={14} aria-hidden="true" />
              Cancel
            </button>
          </div>
        </div>
      );
    }

    return (
      <div
        className="console-confirm console-confirm-danger"
        role="group"
        aria-label={`Confirm removing ${participant.name}`}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !isPending) {
            event.preventDefault();
            cancelConfirm(participant.id, 'remove');
          }
        }}
      >
        <p>
          Remove <strong>{participant.name}</strong> from this celebration? Their invitation link
          stops working and this cannot be undone.
        </p>
        <div className="console-form-actions">
          <button
            type="button"
            className="app-button app-button-danger app-button-sm"
            onClick={() => void handleConfirm(participant)}
            disabled={isPending}
          >
            <Trash2 size={14} aria-hidden="true" />
            {isPending ? 'Removing…' : 'Remove participant'}
          </button>
          <button
            type="button"
            className="app-button app-button-secondary app-button-sm"
            onClick={() => cancelConfirm(participant.id, 'remove')}
            disabled={isPending}
          >
            <X size={14} aria-hidden="true" />
            Cancel
          </button>
        </div>
      </div>
    );
  }

  const actionButtonsDisabled = pendingAction !== null || addBusy || editBusy;

  return (
    <section className="console-card" aria-labelledby="console-participants-heading">
      <div className="console-card-head">
        <div>
          <h2 id="console-participants-heading">Participants</h2>
          <p>
            Manage the roster and private invitation links. Email addresses are never displayed
            here.
          </p>
        </div>
        <span className="count-pill">
          {participants.length} {participants.length === 1 ? 'participant' : 'participants'}
        </span>
      </div>

      {!canEditRoster ? (
        <p className="console-lock-note">
          {group.status === 'archived'
            ? 'This celebration is archived. Participants and invitation links are read-only.'
            : 'Participants can only be added, edited, or removed while the celebration is in draft or open status. You can still create new invitation links and send invitation emails.'}
        </p>
      ) : null}

      {feedback ? (
        <div
          className={`app-alert ${
            feedback.tone === 'success' ? 'app-alert-success' : 'app-alert-error'
          }`}
          role={feedback.tone === 'success' ? 'status' : 'alert'}
        >
          {feedback.tone === 'success' ? <Check size={16} aria-hidden="true" /> : null}
          <span>{feedback.message}</span>
        </div>
      ) : null}

      {canEditRoster && !showAdd ? (
        <div className="console-card-action">
          <button
            type="button"
            className="app-button app-button-primary app-button-sm"
            onClick={openAddForm}
            disabled={actionButtonsDisabled}
          >
            <Plus size={15} aria-hidden="true" />
            Add participant
          </button>
        </div>
      ) : null}

      {canEditRoster && showAdd ? (
        <form className="console-add-form" noValidate onSubmit={handleAdd}>
          <h3>Add participant</h3>
          {addError ? (
            <div className="app-alert app-alert-error" role="alert">
              {addError}
            </div>
          ) : null}
          <div className="console-form-row">
            <div className="app-field">
              <label className="app-label" htmlFor="add-participant-name">
                Name
              </label>
              <input
                id="add-participant-name"
                className={`app-input${addFieldErrors.name ? ' has-error' : ''}`}
                type="text"
                value={addName}
                onChange={(event) => setAddName(event.target.value)}
                maxLength={32}
                autoComplete="off"
                disabled={addBusy}
                aria-invalid={addFieldErrors.name ? true : undefined}
              />
              {addFieldErrors.name ? (
                <p className="app-error-text">{getFieldErrorMessage(addFieldErrors, 'name')}</p>
              ) : null}
            </div>
            <div className="app-field">
              <label className="app-label" htmlFor="add-participant-email">
                Email address (optional)
              </label>
              <input
                id="add-participant-email"
                className={`app-input${addFieldErrors.email ? ' has-error' : ''}`}
                type="email"
                value={addEmail}
                onChange={(event) => setAddEmail(event.target.value)}
                placeholder="For invitation emails"
                autoComplete="off"
                inputMode="email"
                autoCapitalize="none"
                spellCheck={false}
                disabled={addBusy}
                aria-invalid={addFieldErrors.email ? true : undefined}
              />
              {addFieldErrors.email ? (
                <p className="app-error-text">{getFieldErrorMessage(addFieldErrors, 'email')}</p>
              ) : null}
            </div>
          </div>
          <label className="app-checkbox">
            <input
              type="checkbox"
              checked={addDraws}
              onChange={(event) => setAddDraws(event.target.checked)}
              disabled={addBusy}
            />
            <span>Drawing a name</span>
          </label>
          <div className="console-form-actions">
            <button
              type="submit"
              className="app-button app-button-primary app-button-sm"
              disabled={addBusy}
            >
              <Plus size={14} aria-hidden="true" />
              {addBusy ? 'Adding…' : 'Add participant'}
            </button>
            <button
              type="button"
              className="app-button app-button-secondary app-button-sm"
              onClick={closeAddForm}
              disabled={addBusy}
            >
              <X size={14} aria-hidden="true" />
              Cancel
            </button>
          </div>
        </form>
      ) : null}

      {participants.length === 0 ? (
        <p className="console-muted">No participants yet.</p>
      ) : (
        <ul className="participant-list">
          {participants.map((participant) => {
            const isEditing = editingId === participant.id;
            const rowConfirmOpen = confirm?.participantId === participant.id;
            return (
              <li className="participant-row" key={participant.id}>
                {isEditing ? (
                  <form
                    className="console-edit-form"
                    noValidate
                    onSubmit={(event) => handleEdit(event, participant)}
                  >
                    {editError ? (
                      <div className="app-alert app-alert-error" role="alert">
                        {editError}
                      </div>
                    ) : null}
                    <div className="console-form-row">
                      <div className="app-field">
                        <label className="app-label" htmlFor={`edit-name-${participant.id}`}>
                          Name
                        </label>
                        <input
                          id={`edit-name-${participant.id}`}
                          className={`app-input${editFieldErrors.name ? ' has-error' : ''}`}
                          type="text"
                          value={editName}
                          onChange={(event) => setEditName(event.target.value)}
                          maxLength={32}
                          autoComplete="off"
                          disabled={editBusy}
                          aria-invalid={editFieldErrors.name ? true : undefined}
                        />
                        {editFieldErrors.name ? (
                          <p className="app-error-text">
                            {getFieldErrorMessage(editFieldErrors, 'name')}
                          </p>
                        ) : null}
                      </div>
                      <div className="app-field">
                        <label className="app-label" htmlFor={`edit-email-${participant.id}`}>
                          New email address (optional)
                        </label>
                        <input
                          id={`edit-email-${participant.id}`}
                          className={`app-input${editFieldErrors.email ? ' has-error' : ''}`}
                          type="email"
                          value={editEmail}
                          onChange={(event) => setEditEmail(event.target.value)}
                          placeholder={
                            participant.hasEmail
                              ? 'Leave blank to keep the current email'
                              : 'Add an email for invitation delivery'
                          }
                          autoComplete="off"
                          inputMode="email"
                          autoCapitalize="none"
                          spellCheck={false}
                          disabled={editBusy || editRemoveEmail}
                          aria-invalid={editFieldErrors.email ? true : undefined}
                        />
                        {editFieldErrors.email ? (
                          <p className="app-error-text">
                            {getFieldErrorMessage(editFieldErrors, 'email')}
                          </p>
                        ) : null}
                      </div>
                    </div>
                    <div className="console-edit-options">
                      <label className="app-checkbox">
                        <input
                          type="checkbox"
                          checked={editDraws}
                          onChange={(event) => setEditDraws(event.target.checked)}
                          disabled={editBusy}
                        />
                        <span>Drawing a name</span>
                      </label>
                      {participant.hasEmail ? (
                        <label className="app-checkbox">
                          <input
                            type="checkbox"
                            checked={editRemoveEmail}
                            onChange={(event) => setEditRemoveEmail(event.target.checked)}
                            disabled={editBusy}
                          />
                          <span>Remove stored email address</span>
                        </label>
                      ) : null}
                    </div>
                    <div className="console-form-actions">
                      <button
                        type="submit"
                        className="app-button app-button-primary app-button-sm"
                        disabled={editBusy}
                      >
                        <Check size={14} aria-hidden="true" />
                        {editBusy ? 'Saving…' : 'Save changes'}
                      </button>
                      <button
                        type="button"
                        className="app-button app-button-secondary app-button-sm"
                        onClick={cancelEdit}
                        disabled={editBusy}
                      >
                        <X size={14} aria-hidden="true" />
                        Cancel
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="participant-row-main">
                    <div className="participant-info">
                      <div className="participant-name-line">
                        <strong>{participant.name}</strong>
                        {participant.isOrganiser ? (
                          <span className="tag tag-organiser">Organiser</span>
                        ) : null}
                        {!participant.participatesInDraw ? (
                          <span className="tag tag-muted">Not drawing</span>
                        ) : null}
                      </div>
                      <div className="participant-meta">
                        <span className={`invite-badge invite-${participant.inviteStatus}`}>
                          {formatInviteStatusLabel(participant.inviteStatus)}
                        </span>
                        <span className={`email-status${participant.hasEmail ? ' has-email' : ''}`}>
                          {participant.hasEmail ? 'Email on file' : 'No email on file'}
                        </span>
                      </div>
                    </div>
                    {(canEditRoster || canManageLinks) && (
                      <div className="participant-actions">
                        {canEditRoster ? (
                          <button
                            type="button"
                            className="app-button app-button-secondary app-button-sm"
                            onClick={() => startEdit(participant)}
                            disabled={actionButtonsDisabled}
                          >
                            <Pencil size={14} aria-hidden="true" />
                            Edit
                          </button>
                        ) : null}
                        {canManageLinks ? (
                          <button
                            ref={(el) => {
                              confirmTriggerRefs.current.set(`${participant.id}:rotate`, el);
                            }}
                            type="button"
                            className="app-button app-button-secondary app-button-sm"
                            onClick={() => {
                              setFeedback(null);
                              setConfirm({ action: 'rotate', participantId: participant.id });
                            }}
                            disabled={actionButtonsDisabled}
                          >
                            <RefreshCw size={14} aria-hidden="true" />
                            Create new link
                          </button>
                        ) : null}
                        {canManageLinks && participant.hasEmail ? (
                          <button
                            ref={(el) => {
                              confirmTriggerRefs.current.set(`${participant.id}:send`, el);
                            }}
                            type="button"
                            className="app-button app-button-secondary app-button-sm"
                            onClick={() => {
                              setFeedback(null);
                              setConfirm({ action: 'send', participantId: participant.id });
                            }}
                            disabled={actionButtonsDisabled}
                          >
                            <Mail size={14} aria-hidden="true" />
                            Send invite email
                          </button>
                        ) : null}
                        {canEditRoster && !participant.isOrganiser ? (
                          <button
                            ref={(el) => {
                              confirmTriggerRefs.current.set(`${participant.id}:remove`, el);
                            }}
                            type="button"
                            className="app-button app-button-ghost app-button-sm participant-remove"
                            onClick={() => {
                              setFeedback(null);
                              setConfirm({ action: 'remove', participantId: participant.id });
                            }}
                            disabled={actionButtonsDisabled}
                          >
                            <Trash2 size={14} aria-hidden="true" />
                            Remove
                          </button>
                        ) : null}
                      </div>
                    )}
                  </div>
                )}

                {!isEditing && rowConfirmOpen ? renderConfirm(participant) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
