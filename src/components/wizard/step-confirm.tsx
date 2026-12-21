'use client';

import { Check, MailCheck, Pencil, ShieldCheck } from 'lucide-react';
import { OTP_LENGTH } from '@/lib/validation/schemas';
import { buildWizardReview } from '@/lib/wizard/review';
import type { WizardStepIndex } from '@/lib/wizard/state';
import type { ConfirmStepProps } from './step-types';
import { FieldError, StepHeading } from './step-utils';

function EditButton({
  step,
  label,
  onEditStep,
}: {
  step: WizardStepIndex;
  label: string;
  onEditStep: (step: WizardStepIndex) => void;
}) {
  return (
    <button
      type="button"
      className="edit-step-button"
      onClick={() => onEditStep(step)}
      aria-label={`Edit ${label}`}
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
  onRequestOtp,
  onVerifyOtp,
  onCreateGroup,
  onGoToEmail,
}: ConfirmStepProps) {
  const review = buildWizardReview(draft);
  const otpError = showErrors ? errors.otpCode : undefined;
  const saved = otp.savedGroup !== null;
  const verified = otp.verifyStatus === 'verified';
  const sending = otp.requestStatus === 'sending';
  const verifying = otp.verifyStatus === 'verifying';
  const saving = otp.saveStatus === 'saving';
  const resendLabel =
    otp.cooldownSeconds > 0 ? `Resend code (${otp.cooldownSeconds} sec)` : 'Resend code';
  const initialLabel =
    otp.cooldownSeconds > 0 ? `Send code (${otp.cooldownSeconds} sec)` : 'Email me a 6-digit code';
  const canRequestCode = !saving && !sending && !verified && otp.cooldownSeconds === 0 && !saved;
  const expiryMinutes =
    otp.expiresInSeconds && otp.expiresInSeconds > 0
      ? Math.max(1, Math.round(otp.expiresInSeconds / 60))
      : 10;

  return (
    <div className="step-form confirm-step">
      <StepHeading
        intro={
          saved
            ? 'Your celebration details were saved with the currently available API.'
            : 'Review everything below and confirm your email address. No email is sent until you ask for a code.'
        }
      >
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
            <EditButton step={0} label="organiser details" onEditStep={onEditStep} />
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
            <EditButton step={1} label="participants" onEditStep={onEditStep} />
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
            <EditButton step={2} label="exclusions" onEditStep={onEditStep} />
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
            <EditButton step={3} label="event and occasion" onEditStep={onEditStep} />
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
            <EditButton step={4} label="event date" onEditStep={onEditStep} />
          </div>
          <p className="review-summary-line">{review.date.label}</p>
        </div>

        <div className="review-section">
          <div className="review-section-header">
            <h4>Gift budget</h4>
            <EditButton step={5} label="gift budget" onEditStep={onEditStep} />
          </div>
          <p className="review-summary-line">{review.budget.label}</p>
        </div>

        <div className="review-section">
          <div className="review-section-header">
            <h4>Invitation message</h4>
            <EditButton step={6} label="invitation message" onEditStep={onEditStep} />
          </div>
          <p className="review-message">{review.message}</p>
        </div>

        <div className="review-section">
          <div className="review-section-header">
            <h4>Organiser email</h4>
            <EditButton step={7} label="organiser email" onEditStep={onEditStep} />
          </div>
          <p className="review-summary-line review-email">{review.email}</p>
        </div>
      </section>

      {saved && otp.savedGroup ? (
        <section className="success-card" role="status" aria-labelledby="saved-group-heading">
          <span className="success-icon" aria-hidden="true">
            <Check size={20} />
          </span>
          <div>
            <h3 id="saved-group-heading">Celebration details saved</h3>
            <p>
              <strong>{otp.savedGroup.title}</strong> was saved as a metadata-only group
              (participant count: 0).
            </p>
            <p className="saved-group-id">
              Group ID: <code>{otp.savedGroup.id}</code>
            </p>
            <p>
              Your full draft is still saved in this browser. Changes made after saving do not
              update the saved group, and participants, exclusions, and invitations have not been
              stored on the server.
            </p>
          </div>
        </section>
      ) : (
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
                Your email session is confirmed. You can now save the celebration details that the
                current API supports.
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
                <button type="button" className="button-secondary" onClick={onGoToEmail}>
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
                      Code sent to <strong>{review.email}</strong>. Enter the {OTP_LENGTH}-digit
                      code from your email. It expires in about {expiryMinutes} minutes.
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
                        aria-describedby={
                          otpError ? 'otp-code-error otp-code-hint' : 'otp-code-hint'
                        }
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
                      <button
                        type="submit"
                        className="button-primary"
                        disabled={verifying || saving}
                      >
                        {verifying ? 'Verifying…' : 'Verify email'}
                      </button>
                    </div>
                  </form>
                </div>
              ) : null}
            </>
          )}

          {verified && !saved ? (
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
                {saving ? 'Saving details…' : 'Save celebration details'}
              </button>
            </div>
          ) : null}

          <div className="boundary-note">
            <strong>What gets saved right now</strong>
            <p>
              MerryMeet currently verifies your email and saves celebration metadata only.
              Participants, exclusion rules, and invitations need future backend endpoints, so they
              are not sent or stored by this step. Your full draft stays saved in this browser.
            </p>
          </div>
        </section>
      )}
    </div>
  );
}
