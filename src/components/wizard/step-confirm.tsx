'use client';

import { ArrowRight, Check, MailCheck, Pencil, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { OTP_LENGTH } from '@/lib/validation/schemas';
import { formatInrMinor, formatIsoDateLong } from '@/lib/wizard/catalog';
import { buildWizardReview } from '@/lib/wizard/review';
import type { WizardStepIndex } from '@/lib/wizard/state';
import type { ConfirmStepProps } from './step-types';
import { FieldError, StepHeading } from './step-utils';

function EditButton({
  step,
  label,
  onEditStep,
  disabled,
}: {
  step: WizardStepIndex;
  label: string;
  onEditStep: (step: WizardStepIndex) => void;
  disabled: boolean;
}) {
  return (
    <button
      type="button"
      className="edit-step-button"
      onClick={() => onEditStep(step)}
      aria-label={`Edit ${label}`}
      disabled={disabled}
    >
      <Pencil size={14} aria-hidden="true" /> Edit
    </button>
  );
}

export function StepConfirm({
  draft,
  errors,
  showErrors,
  onPatch,
  onEditStep,
  otp,
  completion,
  draftCleanupWarning,
  onRequestOtp,
  onVerifyOtp,
  onCreateGroup,
  onGoToEmail,
}: ConfirmStepProps) {
  const review = buildWizardReview(draft);
  const saving = otp.saveStatus === 'saving';

  if (completion) {
    const group = completion.group;
    const participantLabel = `${completion.participantCount} ${
      completion.participantCount === 1 ? 'participant' : 'participants'
    }`;
    const typeLabel = group.type === 'draw' ? 'Draw names' : 'Wish-list only';
    const dateLabel = group.eventDate ? formatIsoDateLong(group.eventDate) : 'Not set';
    const budgetLabel = group.budgetMinor !== null ? formatInrMinor(group.budgetMinor) : 'Not set';
    const excludeModeLabel = group.excludeMode === 'manual' ? 'Manual exclusions' : 'No exclusions';

    return (
      <div className="step-form confirm-step">
        <StepHeading intro="Your celebration, participants, and exclusion rules were saved together. Copy each one-time invitation link below; the links are shown only once and are not stored in this browser.">
          Your celebration is ready
        </StepHeading>

        <section className="success-card" role="status" aria-labelledby="completed-group-heading">
          <span className="success-icon" aria-hidden="true">
            <Check size={20} />
          </span>
          <div>
            <h3 id="completed-group-heading">Celebration created</h3>
            <p>
              <strong>{group.title}</strong> is ready with {participantLabel}.
            </p>
            <p className="saved-group-id">
              Group ID: <code>{group.id}</code>
            </p>
            <p>
              No emails were sent. Share each invitation link below yourself. For privacy, these
              links will not be shown again after you leave or refresh this page.
            </p>
          </div>
        </section>

        {draftCleanupWarning ? (
          <p className="verification-error" role="alert">
            {draftCleanupWarning}
          </p>
        ) : null}

        <section className="review-card" aria-labelledby="completion-summary-heading">
          <div className="review-card-head">
            <h3 id="completion-summary-heading">Celebration summary</h3>
          </div>
          <div className="review-section">
            <dl className="review-grid">
              <div>
                <dt>Celebration name</dt>
                <dd>{group.title}</dd>
              </div>
              <div>
                <dt>Occasion</dt>
                <dd>{group.occasion}</dd>
              </div>
              <div>
                <dt>Type</dt>
                <dd>{typeLabel}</dd>
              </div>
              <div>
                <dt>Event date</dt>
                <dd>{dateLabel}</dd>
              </div>
              <div>
                <dt>Gift budget</dt>
                <dd>{budgetLabel}</dd>
              </div>
              <div>
                <dt>Exclusions</dt>
                <dd>{excludeModeLabel}</dd>
              </div>
              <div>
                <dt>Participants</dt>
                <dd>{participantLabel}</dd>
              </div>
              <div>
                <dt>Status</dt>
                <dd>{group.status === 'open' ? 'Open' : group.status}</dd>
              </div>
            </dl>
          </div>
        </section>

        <section className="review-card" aria-labelledby="completion-invites-heading">
          <div className="review-card-head">
            <h3 id="completion-invites-heading">One-time invitation links</h3>
            <p>
              Each person has a private link. Copy and share it directly; it is shown only once and
              never saved in this browser.
            </p>
          </div>
          <div className="review-section">
            <ul className="completion-invite-list">
              {completion.participants.map((participant) => (
                <li key={participant.id} className="completion-invite-item">
                  <div className="completion-invite-person">
                    <strong>{participant.name}</strong>
                    {participant.isOrganiser ? <span className="review-tag">Organiser</span> : null}
                    {!participant.participatesInDraw ? (
                      <span className="review-tag muted">Not drawing</span>
                    ) : null}
                  </div>
                  <code className="completion-invite-url">{participant.inviteUrl}</code>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <div className="verification-actions completion-actions">
          <Link href={`/groups/${group.id}`} className="button-primary">
            Open group console <ArrowRight size={16} aria-hidden="true" />
          </Link>
          <Link href="/dashboard" className="button-secondary">
            Go to dashboard
          </Link>
        </div>
      </div>
    );
  }

  const otpError = showErrors ? errors.otpCode : undefined;
  const verified = otp.verifyStatus === 'verified';
  const sending = otp.requestStatus === 'sending';
  const verifying = otp.verifyStatus === 'verifying';
  const resendLabel =
    otp.cooldownSeconds > 0 ? `Resend code (${otp.cooldownSeconds} sec)` : 'Resend code';
  const initialLabel =
    otp.cooldownSeconds > 0 ? `Send code (${otp.cooldownSeconds} sec)` : 'Email me a 6-digit code';
  const canRequestCode = !saving && !sending && !verified && otp.cooldownSeconds === 0;
  const expiryMinutes =
    otp.expiresInSeconds && otp.expiresInSeconds > 0
      ? Math.max(1, Math.round(otp.expiresInSeconds / 60))
      : 10;

  return (
    <div className="step-form confirm-step">
      <StepHeading intro="Review everything below and confirm your email address before creating your celebration. No email is sent until you ask for a code.">
        Check your email to confirm
      </StepHeading>

      <section className="review-card" aria-labelledby="review-card-heading">
        <div className="review-card-head">
          <h3 id="review-card-heading">Review your celebration</h3>
          <p>Use Edit to revisit any earlier step. Your changes are kept automatically.</p>
        </div>

        <div className="review-section">
          <div className="review-section-header">
            <h4>Organiser</h4>
            <EditButton
              step={0}
              label="organiser details"
              onEditStep={onEditStep}
              disabled={saving}
            />
          </div>
          <dl className="review-grid">
            <div>
              <dt>Your name</dt>
              <dd>{review.organiser.name}</dd>
            </div>
            <div>
              <dt>Drawing status</dt>
              <dd>{review.organiser.statusLabel}</dd>
            </div>
          </dl>
        </div>

        <div className="review-section">
          <div className="review-section-header">
            <h4>Participants</h4>
            <EditButton step={1} label="participants" onEditStep={onEditStep} disabled={saving} />
          </div>
          <ul className="review-list">
            {review.participants.map((participant) => (
              <li key={participant.id}>
                <span>{participant.name || 'Unnamed participant'}</span>
                {participant.isOrganiser ? <span className="review-tag">Organiser</span> : null}
                {!participant.isDrawing ? (
                  <span className="review-tag muted">Not drawing</span>
                ) : null}
              </li>
            ))}
          </ul>
          <p className="review-summary-line">
            {review.activeDrawerCount} {review.activeDrawerCount === 1 ? 'person' : 'people'}{' '}
            drawing a name.
          </p>
        </div>

        <div className="review-section">
          <div className="review-section-header">
            <h4>Exclusions</h4>
            <EditButton step={2} label="exclusions" onEditStep={onEditStep} disabled={saving} />
          </div>
          <p className="review-summary-line">
            <strong>{review.exclusions.modeLabel}</strong>
          </p>
          {review.exclusions.hasRules ? (
            <ul className="review-list review-exclusions-list">
              {review.exclusions.entries.map((entry) => (
                <li key={entry.giverId}>
                  <span>
                    <strong>{entry.giverName}</strong> won’t draw {entry.targetNames.join(', ')}
                  </span>
                  <span className="review-tag muted">
                    {entry.direction === 'mutual' ? 'Mutual' : 'One-way'}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="review-summary-line muted">No exclusions set.</p>
          )}
        </div>

        <div className="review-section">
          <div className="review-section-header">
            <h4>Event &amp; occasion</h4>
            <EditButton
              step={3}
              label="event and occasion"
              onEditStep={onEditStep}
              disabled={saving}
            />
          </div>
          <dl className="review-grid">
            <div>
              <dt>Occasion</dt>
              <dd>{review.event.occasion}</dd>
            </div>
            <div>
              <dt>Celebration name</dt>
              <dd>{review.event.groupName}</dd>
            </div>
          </dl>
        </div>

        <div className="review-section">
          <div className="review-section-header">
            <h4>Event date</h4>
            <EditButton step={4} label="event date" onEditStep={onEditStep} disabled={saving} />
          </div>
          <p className="review-summary-line">{review.date.label}</p>
        </div>

        <div className="review-section">
          <div className="review-section-header">
            <h4>Gift budget</h4>
            <EditButton step={5} label="gift budget" onEditStep={onEditStep} disabled={saving} />
          </div>
          <p className="review-summary-line">{review.budget.label}</p>
        </div>

        <div className="review-section">
          <div className="review-section-header">
            <h4>Invitation message</h4>
            <EditButton
              step={6}
              label="invitation message"
              onEditStep={onEditStep}
              disabled={saving}
            />
          </div>
          <p className="review-message">{review.message}</p>
        </div>

        <div className="review-section">
          <div className="review-section-header">
            <h4>Organiser email</h4>
            <EditButton
              step={7}
              label="organiser email"
              onEditStep={onEditStep}
              disabled={saving}
            />
          </div>
          <p className="review-summary-line review-email">{review.email}</p>
        </div>
      </section>

      <section className="verification-card" aria-labelledby="verification-heading">
        <div className="verification-heading">
          <span className="verification-icon" aria-hidden="true">
            {verified ? <ShieldCheck size={20} /> : <MailCheck size={20} />}
          </span>
          <div>
            <h3 id="verification-heading">Confirm your email</h3>
            <p>
              We’ll send a {OTP_LENGTH}-digit code to <strong>{review.email}</strong>.
            </p>
          </div>
        </div>

        {verified ? (
          <div className="verification-verified" role="status">
            <span className="verified-badge">
              <Check size={15} aria-hidden="true" /> Email verified
            </span>
            <p>
              Your email is confirmed. You can now create the celebration, save all participants and
              exclusions, and generate one-time invitation links.
            </p>
          </div>
        ) : (
          <>
            <div className="verification-actions">
              <button
                type="button"
                className="button-primary"
                onClick={onRequestOtp}
                disabled={!canRequestCode}
              >
                {sending ? 'Sending code…' : otp.codeRequested ? resendLabel : initialLabel}
              </button>
              <button
                type="button"
                className="button-secondary"
                onClick={onGoToEmail}
                disabled={saving}
              >
                Change email address
              </button>
            </div>

            {otp.requestStatus === 'error' && otp.requestMessage ? (
              <p className="verification-error" role="alert">
                {otp.requestMessage}
              </p>
            ) : null}

            {otp.codeRequested ? (
              <div className="code-sent-panel">
                {otp.requestStatus !== 'error' ? (
                  <p className="code-sent-status" role="status">
                    Code sent to <strong>{review.email}</strong>. Enter the {OTP_LENGTH}-digit code
                    from your email. It expires in about {expiryMinutes} minutes.
                  </p>
                ) : null}

                <form
                  className="otp-form"
                  noValidate
                  onSubmit={(event) => {
                    event.preventDefault();
                    onVerifyOtp();
                  }}
                >
                  <div className="form-field">
                    <label className="field-label" htmlFor="otp-code">
                      Enter the code from the email
                    </label>
                    <input
                      id="otp-code"
                      className={`text-input otp-input${otpError ? ' has-error' : ''}`}
                      type="text"
                      name="otp-code"
                      value={draft.otpCode}
                      onChange={(event) =>
                        onPatch({
                          otpCode: event.target.value.replace(/\D/g, '').slice(0, OTP_LENGTH),
                        })
                      }
                      placeholder={`${OTP_LENGTH}-digit code`}
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      pattern={`\\d{${OTP_LENGTH}}`}
                      maxLength={OTP_LENGTH}
                      autoCorrect="off"
                      spellCheck={false}
                      disabled={verifying}
                      aria-invalid={otpError ? true : undefined}
                      aria-describedby={otpError ? 'otp-code-error otp-code-hint' : 'otp-code-hint'}
                    />
                    <p id="otp-code-hint" className="field-hint">
                      Enter the {OTP_LENGTH}-digit code. Didn’t receive it? Check your spam folder
                      or request a new code.
                    </p>
                    <FieldError id="otp-code-error" message={otpError} />
                  </div>

                  {otp.verifyStatus === 'error' && otp.verifyMessage ? (
                    <p className="verification-error" role="alert">
                      {otp.verifyMessage}
                    </p>
                  ) : null}

                  <div className="verification-actions">
                    <button type="submit" className="button-primary" disabled={verifying || saving}>
                      {verifying ? 'Verifying…' : 'Verify email'}
                    </button>
                  </div>
                </form>
              </div>
            ) : null}
          </>
        )}

        {verified ? (
          <div className="create-group-panel">
            {otp.saveStatus === 'error' && otp.saveMessage ? (
              <p className="verification-error" role="alert">
                {otp.saveMessage}
              </p>
            ) : null}
            <button
              type="button"
              className="button-primary create-group-button"
              onClick={onCreateGroup}
              disabled={saving}
            >
              {saving ? 'Creating celebration…' : 'Create celebration'}
            </button>
          </div>
        ) : null}

        <div className="boundary-note">
          <strong>What happens when you create your celebration</strong>
          <p>
            MerryMeet saves the celebration details, all named participants, your exclusion rules,
            and a secure invitation link for each person together in one step. No emails are sent
            automatically. The one-time invitation links are shown only in this browser after
            creation and are not stored in your saved draft.
          </p>
        </div>
      </section>
    </div>
  );
}
