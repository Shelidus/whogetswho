'use client';

import { ArrowLeft, KeyRound, Mail, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import {
  ApiClientError,
  getErrorMessage,
  getFieldErrorMessage,
  requestJson,
} from '@/lib/api-client';
import { getSafeNextPath } from '@/lib/auth/redirect';
import { emailSchema, OTP_LENGTH, otpCodeSchema } from '@/lib/validation/schemas';
import { AppHeader } from '@/components/app-header';

interface OtpRequestSuccess {
  status: 'sent';
  cooldownSeconds: number;
  expiresInSeconds: number;
}

interface OtpVerifySuccess {
  user: {
    id: string;
    email: string;
    displayName: string | null;
    createdAt: string;
  };
}

type SignInStage = 'email' | 'code';

export function SignInForm({ nextPath }: { nextPath: string }) {
  const [stage, setStage] = useState<SignInStage>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [emailError, setEmailError] = useState<string | null>(null);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [requesting, setRequesting] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [expiresInSeconds, setExpiresInSeconds] = useState<number | null>(null);
  const requestInFlight = useRef(false);
  const verifyInFlight = useRef(false);

  const safeNext = getSafeNextPath(nextPath);

  const hasCooldown = cooldown > 0;
  useEffect(() => {
    if (!hasCooldown) return;
    const timer = window.setInterval(() => {
      setCooldown((current) => (current <= 1 ? 0 : current - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [hasCooldown]);

  function applyRequestError(error: unknown) {
    if (error instanceof ApiClientError) {
      const emailFieldError = getFieldErrorMessage(error.info.fieldErrors, 'email');
      if (emailFieldError) setEmailError(emailFieldError);
      if (error.info.retryAfterSeconds !== undefined) {
        setCooldown(Math.max(0, Math.ceil(error.info.retryAfterSeconds)));
      }
      setFormError(getErrorMessage(error));
      return;
    }
    setFormError('We could not send a verification code right now. Please try again.');
  }

  async function requestCode(rawEmail: string): Promise<boolean> {
    if (requestInFlight.current) return false;
    requestInFlight.current = true;
    setEmailError(null);
    setFormError(null);
    setRequesting(true);
    try {
      const response = await requestJson<OtpRequestSuccess>('/api/auth/otp/request', {
        method: 'POST',
        body: JSON.stringify({ email: rawEmail, purpose: 'signin' }),
      });
      setCooldown(
        Number.isFinite(response.cooldownSeconds)
          ? Math.max(0, Math.ceil(response.cooldownSeconds))
          : 0,
      );
      setExpiresInSeconds(
        Number.isFinite(response.expiresInSeconds)
          ? Math.max(0, Math.floor(response.expiresInSeconds))
          : null,
      );
      return true;
    } catch (error) {
      applyRequestError(error);
      return false;
    } finally {
      requestInFlight.current = false;
      setRequesting(false);
    }
  }

  async function handleRequestSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = emailSchema.safeParse(email);
    if (!parsed.success) {
      setEmailError(parsed.error.issues[0]?.message ?? 'Enter a valid email address.');
      setFormError(null);
      return;
    }
    const normalized = parsed.data;
    setEmail(normalized);
    const sent = await requestCode(normalized);
    if (sent) {
      setCode('');
      setCodeError(null);
      setStage('code');
    }
  }

  async function handleResend() {
    if (cooldown > 0) return;
    const parsed = emailSchema.safeParse(email);
    if (!parsed.success) {
      setStage('email');
      setEmailError(parsed.error.issues[0]?.message ?? 'Enter a valid email address.');
      return;
    }
    const sent = await requestCode(parsed.data);
    if (sent) {
      setCode('');
      setCodeError(null);
    }
  }

  async function handleVerify(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (verifyInFlight.current) return;
    const parsedCode = otpCodeSchema.safeParse(code);
    if (!parsedCode.success) {
      setCodeError(parsedCode.error.issues[0]?.message ?? 'Enter the 6-digit verification code.');
      setFormError(null);
      return;
    }

    verifyInFlight.current = true;
    setCodeError(null);
    setFormError(null);
    setVerifying(true);
    try {
      await requestJson<OtpVerifySuccess>('/api/auth/otp/verify', {
        method: 'POST',
        body: JSON.stringify({
          email: email.trim().toLowerCase(),
          code: parsedCode.data,
          purpose: 'signin',
        }),
      });
      window.location.replace(getSafeNextPath(safeNext));
    } catch (error) {
      if (error instanceof ApiClientError) {
        const fieldCode = getFieldErrorMessage(error.info.fieldErrors, 'code');
        if (fieldCode) setCodeError(fieldCode);
        if (error.info.retryAfterSeconds !== undefined) {
          setCooldown(Math.max(0, Math.ceil(error.info.retryAfterSeconds)));
        }
        setFormError(getErrorMessage(error));
      } else {
        setFormError('We could not verify that code right now. Please try again.');
      }
      setVerifying(false);
    } finally {
      verifyInFlight.current = false;
    }
  }

  function handleChangeEmail() {
    setStage('email');
    setCode('');
    setCodeError(null);
    setFormError(null);
    setCooldown(0);
    setExpiresInSeconds(null);
  }

  const expiryMinutes =
    expiresInSeconds && expiresInSeconds > 0 ? Math.max(1, Math.round(expiresInSeconds / 60)) : 10;
  const busy = requesting || verifying;

  return (
    <div className="app-page signin-page">
      <AppHeader showSignInLink={false} />
      <main id="main-content" tabIndex={-1} className="app-main signin-main">
        <div className="signin-layout">
          <aside className="signin-aside">
            <span className="app-kicker app-kicker-light">Passwordless access</span>
            <h1>
              Welcome back to <em>MerryMeet</em>
            </h1>
            <p>
              Sign in with a one-time code sent to your email to manage your celebrations and
              invitation links.
            </p>
            <ul className="signin-assurance-list">
              <li>
                <ShieldCheck size={16} aria-hidden="true" /> No password to remember or reuse.
              </li>
              <li>
                <KeyRound size={16} aria-hidden="true" /> Organiser screens never expose secret
                assignments.
              </li>
            </ul>
            <p className="signin-aside-note">
              Starting a new celebration? You can <Link href="/create">create one here</Link>.
            </p>
          </aside>

          <section className="signin-panel" aria-labelledby="signin-heading">
            {stage === 'email' ? (
              <form className="signin-form" noValidate onSubmit={handleRequestSubmit}>
                <div className="signin-panel-head">
                  <span className="signin-panel-icon" aria-hidden="true">
                    <Mail size={20} />
                  </span>
                  <div>
                    <h2 id="signin-heading">Sign in to your dashboard</h2>
                    <p>Enter your email and we’ll send you a {OTP_LENGTH}-digit code.</p>
                  </div>
                </div>

                {formError ? (
                  <div className="app-alert app-alert-error" role="alert">
                    {formError}
                  </div>
                ) : null}

                <div className="app-field">
                  <label className="app-label" htmlFor="signin-email">
                    Email address
                  </label>
                  <input
                    id="signin-email"
                    className={`app-input${emailError ? ' has-error' : ''}`}
                    type="email"
                    name="email"
                    value={email}
                    onChange={(event) => {
                      setEmail(event.target.value);
                      if (emailError) setEmailError(null);
                    }}
                    placeholder="you@example.com"
                    autoComplete="email"
                    inputMode="email"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    disabled={requesting}
                    aria-invalid={emailError ? true : undefined}
                    aria-describedby={emailError ? 'signin-email-error' : undefined}
                  />
                  {emailError ? (
                    <p id="signin-email-error" className="app-error-text">
                      {emailError}
                    </p>
                  ) : null}
                </div>

                <button
                  type="submit"
                  className="app-button app-button-primary signin-submit"
                  disabled={requesting || cooldown > 0}
                >
                  {requesting
                    ? 'Sending code…'
                    : cooldown > 0
                      ? `Send code again in ${cooldown}s`
                      : 'Email me a 6-digit code'}
                </button>
                <p className="app-hint signin-switch">
                  New to MerryMeet? <Link href="/create">Create a celebration</Link> to get started.
                </p>
              </form>
            ) : (
              <form className="signin-form" noValidate onSubmit={handleVerify}>
                <div className="signin-panel-head">
                  <span className="signin-panel-icon" aria-hidden="true">
                    <KeyRound size={20} />
                  </span>
                  <div>
                    <h2 id="signin-heading">Check your email</h2>
                    <p>
                      We sent a {OTP_LENGTH}-digit code to <strong>{email}</strong>.
                    </p>
                  </div>
                </div>

                {formError ? (
                  <div className="app-alert app-alert-error" role="alert">
                    {formError}
                  </div>
                ) : null}

                <div className="signin-code-status" role="status">
                  Enter the code from your email. It expires in about {expiryMinutes} minutes.
                </div>

                <div className="app-field">
                  <label className="app-label" htmlFor="signin-code">
                    Verification code
                  </label>
                  <input
                    id="signin-code"
                    className={`app-input signin-otp-input${codeError ? ' has-error' : ''}`}
                    type="text"
                    name="code"
                    value={code}
                    onChange={(event) => {
                      setCode(event.target.value.replace(/\D/g, '').slice(0, OTP_LENGTH));
                      if (codeError) setCodeError(null);
                    }}
                    placeholder={`${OTP_LENGTH}-digit code`}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    pattern={`\\d{${OTP_LENGTH}}`}
                    maxLength={OTP_LENGTH}
                    autoCorrect="off"
                    spellCheck={false}
                    disabled={verifying}
                    aria-invalid={codeError ? true : undefined}
                    aria-describedby={codeError ? 'signin-code-error' : undefined}
                  />
                  {codeError ? (
                    <p id="signin-code-error" className="app-error-text">
                      {codeError}
                    </p>
                  ) : null}
                </div>

                <button
                  type="submit"
                  className="app-button app-button-primary signin-submit"
                  disabled={verifying || busy}
                >
                  {verifying ? 'Verifying…' : 'Verify and sign in'}
                </button>

                <div className="signin-code-actions">
                  <button
                    type="button"
                    className="app-button app-button-secondary"
                    onClick={handleResend}
                    disabled={requesting || verifying || cooldown > 0}
                  >
                    {requesting
                      ? 'Sending…'
                      : cooldown > 0
                        ? `Resend code (${cooldown}s)`
                        : 'Resend code'}
                  </button>
                  <button
                    type="button"
                    className="app-button app-button-ghost"
                    onClick={handleChangeEmail}
                    disabled={verifying}
                  >
                    <ArrowLeft size={15} aria-hidden="true" /> Use a different email
                  </button>
                </div>
              </form>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
