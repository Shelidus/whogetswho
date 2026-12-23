'use client';

import { AlertTriangle, Check, Mail, RefreshCw, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppHeader } from '@/components/app-header';
import {
  ApiClientError,
  getErrorMessage,
  requestJson,
} from '@/lib/api-client';
import {
  extractInviteTokenFromHash,
  stripInviteFragmentFromUrl,
} from '@/lib/invitations/fragment';
import type {
  InvitationGroupSummary,
  InvitationParticipantSummary,
} from '@/lib/invitations/types';
import {
  formatBudgetLabel,
  formatEventDateLabel,
  formatGroupTypeLabel,
} from '@/lib/display';

interface InvitationResolveResponse {
  group: InvitationGroupSummary;
  participant: InvitationParticipantSummary;
  canAccept: boolean;
}

interface InvitationAcceptResponse {
  accepted: true;
  group: InvitationGroupSummary;
  participant: InvitationParticipantSummary;
}

type InvitePhase = 'checking' | 'invalid' | 'load_error' | 'ready' | 'accepted';

function InvitationSummary({
  group,
  participantName,
}: {
  group: InvitationGroupSummary;
  participantName: string;
}) {
  const eventDate = formatEventDateLabel(group.eventDate);
  const budget = formatBudgetLabel(group.budgetMinor, group.currency);
  return (
    <div className="invite-summary">
      <dl className="invite-detail-grid">
        <div>
          <dt>Invited participant</dt>
          <dd>{participantName}</dd>
        </div>
        <div>
          <dt>Occasion</dt>
          <dd>{group.occasion}</dd>
        </div>
        <div>
          <dt>Celebration type</dt>
          <dd>{formatGroupTypeLabel(group.type)}</dd>
        </div>
        {eventDate ? (
          <div>
            <dt>Event date</dt>
            <dd>{eventDate}</dd>
          </div>
        ) : null}
        {budget ? (
          <div>
            <dt>Gift budget</dt>
            <dd>{budget}</dd>
          </div>
        ) : null}
      </dl>
      {group.description ? (
        <div className="invite-message">
          <h2>Message from the organiser</h2>
          <p>{group.description}</p>
        </div>
      ) : null}
    </div>
  );
}

export function InvitationAcceptance() {
  const tokenRef = useRef<string | null>(null);
  const startedRef = useRef(false);
  const [phase, setPhase] = useState<InvitePhase>('checking');
  const [invite, setInvite] = useState<InvitationResolveResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [accepting, setAccepting] = useState(false);
  const [acceptError, setAcceptError] = useState<string | null>(null);

  const resolveToken = useCallback(async (rawToken: string | null) => {
    if (!rawToken) {
      setInvite(null);
      setLoadError(null);
      setPhase('invalid');
      return;
    }
    setPhase('checking');
    setLoadError(null);
    setAcceptError(null);
    try {
      const data = await requestJson<InvitationResolveResponse>('/api/invitation/resolve', {
        method: 'POST',
        body: JSON.stringify({ token: rawToken }),
      });
      setInvite(data);
      setPhase('ready');
    } catch (error) {
      if (error instanceof ApiClientError) {
        if (error.info.status === 400 || error.info.status === 404) {
          setInvite(null);
          setPhase('invalid');
          return;
        }
        setLoadError(
          getErrorMessage(
            error,
            'We could not check this invitation right now. Please try again.',
          ),
        );
        setPhase('load_error');
        return;
      }
      setLoadError('We could not check this invitation right now. Please try again.');
      setPhase('load_error');
    }
  }, []);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    const token = extractInviteTokenFromHash(window.location.hash);
    tokenRef.current = token;
    // Remove the fragment immediately; the raw token stays only in memory.
    stripInviteFragmentFromUrl();
    void resolveToken(token);
  }, [resolveToken]);

  async function handleAccept() {
    const token = tokenRef.current;
    if (!token || accepting || phase !== 'ready') return;
    setAccepting(true);
    setAcceptError(null);
    try {
      const data = await requestJson<InvitationAcceptResponse>('/api/invitation/accept', {
        method: 'POST',
        body: JSON.stringify({ token }),
      });
      setInvite({
        group: data.group,
        participant: data.participant,
        canAccept: false,
      });
      setPhase('accepted');
    } catch (error) {
      if (error instanceof ApiClientError) {
        if (error.info.status === 400 || error.info.status === 404) {
          setInvite(null);
          setPhase('invalid');
          return;
        }
        setAcceptError(
          getErrorMessage(
            error,
            "We couldn't confirm your invitation right now. Please try again.",
          ),
        );
        return;
      }
      setAcceptError("We couldn't confirm your invitation right now. Please try again.");
    } finally {
      setAccepting(false);
    }
  }

  function handleRetryResolve() {
    const token = tokenRef.current;
    if (!token) {
      setPhase('invalid');
      return;
    }
    void resolveToken(token);
  }

  let body: React.ReactNode;

  if (phase === 'checking') {
    body = (
      <div className="invite-body" role="status">
        <span className="invite-icon invite-icon-neutral" aria-hidden="true">
          <RefreshCw size={24} className="app-spin" />
        </span>
        <span className="app-kicker">Private invitation</span>
        <h1>Checking your invitation</h1>
        <p className="invite-lead">
          Hold tight — we&apos;re confirming this private invitation link.
        </p>
      </div>
    );
  } else if (phase === 'invalid') {
    body = (
      <div className="invite-body">
        <span className="invite-icon invite-icon-danger" aria-hidden="true">
          <AlertTriangle size={24} />
        </span>
        <span className="app-kicker">Invitation unavailable</span>
        <h1>This invitation link isn&apos;t valid</h1>
        <p className="invite-lead">
          This link is invalid, incomplete, or has been replaced. Ask the organiser for a new
          invitation link to join the celebration.
        </p>
        <div className="invite-actions">
          <Link className="app-button app-button-secondary" href="/">
            Go to MerryMeet home
          </Link>
        </div>
      </div>
    );
  } else if (phase === 'load_error') {
    body = (
      <div className="invite-body">
        <span className="invite-icon invite-icon-danger" aria-hidden="true">
          <AlertTriangle size={24} />
        </span>
        <span className="app-kicker">Invitation unavailable</span>
        <h1>We couldn&apos;t check this invitation</h1>
        <div className="app-alert app-alert-error" role="alert">
          {loadError ?? 'We could not check this invitation right now. Please try again.'}
        </div>
        <div className="invite-actions">
          <button
            type="button"
            className="app-button app-button-primary"
            onClick={handleRetryResolve}
          >
            <RefreshCw size={15} aria-hidden="true" />
            Try again
          </button>
          <Link className="app-button app-button-secondary" href="/">
            Go to MerryMeet home
          </Link>
        </div>
      </div>
    );
  } else if (phase === 'accepted' && invite) {
    body = (
      <div className="invite-body">
        <span className="invite-icon invite-icon-success" aria-hidden="true">
          <Check size={24} />
        </span>
        <span className="app-kicker">Invitation accepted</span>
        <h1>You&apos;re in!</h1>
        <p className="invite-lead">
          You&apos;ve joined <strong>{invite.group.title}</strong> as{' '}
          <strong>{invite.participant.name}</strong>. The organiser can now see that you&apos;ve
          accepted.
        </p>
        <InvitationSummary group={invite.group} participantName={invite.participant.name} />
        <p className="invite-privacy-note">
          <ShieldCheck size={15} aria-hidden="true" />
          This page never shows secret draw assignments or wish lists.
        </p>
        <div className="invite-actions">
          <Link className="app-button app-button-secondary" href="/">
            Go to MerryMeet home
          </Link>
        </div>
      </div>
    );
  } else if (invite) {
    const canAccept = invite.canAccept && invite.participant.inviteStatus === 'pending';
    if (canAccept) {
      body = (
        <div className="invite-body">
          <span className="invite-icon invite-icon-gold" aria-hidden="true">
            <Mail size={24} />
          </span>
          <span className="app-kicker">You&apos;re invited</span>
          <h1>Join {invite.group.title}</h1>
          <p className="invite-lead">
            Hi {invite.participant.name}, you&apos;ve been invited to join this celebration.
            Accept below to let the organiser know you&apos;re taking part.
          </p>
          <InvitationSummary group={invite.group} participantName={invite.participant.name} />

          {acceptError ? (
            <div className="app-alert app-alert-error" role="alert">
              {acceptError}
            </div>
          ) : null}

          <button
            type="button"
            className="app-button app-button-primary invite-accept-button"
            onClick={() => void handleAccept()}
            disabled={accepting}
          >
            <Check size={16} aria-hidden="true" />
            {accepting ? 'Accepting invitation…' : 'Accept invitation'}
          </button>

          <p className="invite-privacy-note">
            <ShieldCheck size={15} aria-hidden="true" />
            No account is required to accept. If you&apos;re already signed in with the email
            address this invitation was sent to, your account will be linked automatically. This
            page never shows who drew whom.
          </p>
        </div>
      );
    } else {
      body = (
        <div className="invite-body">
          <span className="invite-icon invite-icon-success" aria-hidden="true">
            <Check size={24} />
          </span>
          <span className="app-kicker">Invitation accepted</span>
          <h1>You&apos;re already in {invite.group.title}</h1>
          <p className="invite-lead">
            This invitation has already been accepted for{' '}
            <strong>{invite.participant.name}</strong>. There&apos;s nothing else you need to do.
          </p>
          <InvitationSummary group={invite.group} participantName={invite.participant.name} />
          <p className="invite-privacy-note">
            <ShieldCheck size={15} aria-hidden="true" />
            This page never shows secret draw assignments or wish lists.
          </p>
          <div className="invite-actions">
            <Link className="app-button app-button-secondary" href="/">
              Go to MerryMeet home
            </Link>
          </div>
        </div>
      );
    }
  } else {
    body = (
      <div className="invite-body">
        <span className="invite-icon invite-icon-danger" aria-hidden="true">
          <AlertTriangle size={24} />
        </span>
        <h1>This invitation link isn&apos;t valid</h1>
        <p className="invite-lead">
          This link is invalid, incomplete, or has been replaced. Ask the organiser for a new
          invitation link to join the celebration.
        </p>
        <div className="invite-actions">
          <Link className="app-button app-button-secondary" href="/">
            Go to MerryMeet home
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="app-page invite-page">
      <AppHeader />
      <main className="app-main invite-main">
        <section className="invite-card">{body}</section>
      </main>
    </div>
  );
}
