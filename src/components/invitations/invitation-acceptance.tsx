'use client';

import { AlertTriangle, Check, Gift, Mail, RefreshCw, ShieldCheck, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppHeader } from '@/components/app-header';
import { DrawNameSpinner } from '@/components/invitations/draw-name-spinner';
import {
  OwnWishlistSection,
  RecipientWishlistView,
  WishlistOnlyBrowser,
} from '@/components/invitations/wishlist-panel';
import { ApiClientError, getErrorMessage, requestJson } from '@/lib/api-client';
import { extractInviteTokenFromHash, stripInviteFragmentFromUrl } from '@/lib/invitations/fragment';
import type { InvitationGroupSummary, InvitationParticipantSummary } from '@/lib/invitations/types';
import {
  formatBudgetLabel,
  formatDateTimeLabel,
  formatEventDateLabel,
  formatGroupTypeLabel,
} from '@/lib/display';
import type { AssignmentRevealResponse } from '@/lib/validation/schemas';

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
  const [revealing, setRevealing] = useState(false);
  const [revealError, setRevealError] = useState<string | null>(null);
  const [spinningReveal, setSpinningReveal] = useState(false);
  const [activeToken, setActiveToken] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<AssignmentRevealResponse | null>(null);

  const resolveToken = useCallback(async (rawToken: string | null) => {
    setActiveToken(rawToken);
    if (!rawToken) {
      setInvite(null);
      setLoadError(null);
      setSpinningReveal(false);
      setPhase('invalid');
      return;
    }
    setPhase('checking');
    setLoadError(null);
    setAcceptError(null);
    setRevealError(null);
    setSpinningReveal(false);
    setRevealed(null);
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
          getErrorMessage(error, 'We could not check this invitation right now. Please try again.'),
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

  async function handleReveal() {
    const token = tokenRef.current;
    if (!token || revealing) return;
    const shouldAnimateSpin = invite?.participant.inviteStatus === 'joined';
    setRevealing(true);
    setRevealError(null);
    try {
      const data = await requestJson<AssignmentRevealResponse>('/api/invitation/reveal', {
        method: 'POST',
        body: JSON.stringify({ token }),
      });
      setRevealed(data);
      setSpinningReveal(shouldAnimateSpin);
      setInvite((current) =>
        current
          ? {
              ...current,
              participant: { ...current.participant, inviteStatus: 'opened_reveal' },
            }
          : current,
      );
    } catch (error) {
      if (error instanceof ApiClientError) {
        if (error.info.status === 400 && error.info.code === 'VALIDATION_ERROR') {
          setInvite(null);
          setPhase('invalid');
          return;
        }
        if (error.info.status === 404) {
          setInvite(null);
          setPhase('invalid');
          return;
        }
        setRevealError(
          getErrorMessage(error, "We couldn't reveal your assignment right now. Please try again."),
        );
        return;
      }
      setRevealError("We couldn't reveal your assignment right now. Please try again.");
    } finally {
      setRevealing(false);
    }
  }

  function renderRevealSection(currentInvite: InvitationResolveResponse) {
    const { group, participant } = currentInvite;
    if (group.status === 'archived') {
      return (
        <div className="invite-reveal-box" role="status">
          <p className="invite-reveal-note">
            This celebration has been archived and assignments can no longer be revealed.
          </p>
        </div>
      );
    }
    if (group.type !== 'draw') {
      return null;
    }
    if (group.status !== 'drawn') {
      return (
        <div className="invite-reveal-box" role="status">
          <p className="invite-reveal-note">
            Names haven&apos;t been drawn yet. Check back after the organiser runs the draw.
          </p>
        </div>
      );
    }
    if (revealed && spinningReveal) {
      return (
        <DrawNameSpinner
          recipientName={revealed.recipient.name}
          reelNames={revealed.reelNames}
          onComplete={() => setSpinningReveal(false)}
        />
      );
    }
    if (revealed) {
      const revealedTime = formatDateTimeLabel(revealed.revealedAt);
      return (
        <div
          className="invite-reveal-box invite-reveal-result invite-celebrate"
          role="region"
          aria-live="polite"
        >
          <span className="invite-celebrate-badge" aria-hidden="true">
            <Sparkles size={15} /> Match revealed
          </span>
          <span className="app-kicker">Your Secret Santa match</span>
          <h2 className="invite-reveal-name">{revealed.recipient.name}</h2>
          {revealedTime ? (
            <p className="invite-reveal-meta">First revealed {revealedTime}</p>
          ) : null}
          <RecipientWishlistView
            token={activeToken ?? undefined}
            wishlist={revealed.recipient.wishlist}
            currency={currentInvite.group.currency}
            isArchived={currentInvite.group.status === 'archived'}
          />
        </div>
      );
    }

    const isFirstReveal = participant.inviteStatus === 'joined';
    const buttonLabel = isFirstReveal ? 'Draw a Name' : 'View my Secret Santa match';

    return (
      <div className="invite-reveal-box">
        {revealError ? (
          <div className="app-alert app-alert-error" role="alert">
            {revealError}
          </div>
        ) : null}
        <button
          type="button"
          className="app-button app-button-primary invite-accept-button"
          onClick={() => void handleReveal()}
          disabled={revealing}
        >
          <Gift size={16} aria-hidden="true" />
          {revealing ? (isFirstReveal ? 'Drawing a name…' : 'Loading match…') : buttonLabel}
        </button>
      </div>
    );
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
        {renderRevealSection(invite)}
        {activeToken ? (
          <>
            <OwnWishlistSection
              token={activeToken}
              isArchived={invite.group.status === 'archived'}
              currency={invite.group.currency}
            />
            {invite.group.type === 'wishlist_only' ? (
              <WishlistOnlyBrowser
                token={activeToken}
                currency={invite.group.currency}
                isArchived={invite.group.status === 'archived'}
              />
            ) : null}
          </>
        ) : null}
        <p className="invite-privacy-note">
          <ShieldCheck size={15} aria-hidden="true" />
          {revealed
            ? 'Only you can see your match. The organiser never sees who drew whom.'
            : 'Only you can see your match or your wish list.'}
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
            Hi {invite.participant.name}, you&apos;ve been invited to join this celebration. Accept
            below to let the organiser know you&apos;re taking part.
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
            This invitation has already been accepted for <strong>{invite.participant.name}</strong>
            . There&apos;s nothing else you need to do.
          </p>
          <InvitationSummary group={invite.group} participantName={invite.participant.name} />
          {renderRevealSection(invite)}
          {activeToken ? (
            <>
              <OwnWishlistSection
                token={activeToken}
                isArchived={invite.group.status === 'archived'}
                currency={invite.group.currency}
              />
              {invite.group.type === 'wishlist_only' ? (
                <WishlistOnlyBrowser
                  token={activeToken}
                  currency={invite.group.currency}
                  isArchived={invite.group.status === 'archived'}
                />
              ) : null}
            </>
          ) : null}
          <p className="invite-privacy-note">
            <ShieldCheck size={15} aria-hidden="true" />
            {revealed
              ? 'Only you can see your match. The organiser never sees who drew whom.'
              : 'Only you can see your match or your wish list.'}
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
      <main id="main-content" tabIndex={-1} className="app-main invite-main">
        <section className="invite-card">{body}</section>
      </main>
    </div>
  );
}
