'use client';

import { AlertTriangle, RefreshCw, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { AppHeader } from '@/components/app-header';
import { ArchiveCard } from '@/components/console/archive-card';
import { DrawCard } from '@/components/console/draw-card';
import { ExclusionsCard } from '@/components/console/exclusions-card';
import { GroupSettingsCard } from '@/components/console/group-settings-card';
import { IssuedLinksCard, type IssuedLinkItem } from '@/components/console/issued-links-card';
import { ParticipantsCard } from '@/components/console/participants-card';
import {
  ApiClientError,
  getErrorMessage,
  isUnauthenticatedError,
  redirectToSignIn,
  requestJson,
} from '@/lib/api-client';
import type {
  ConsoleExclusionsSnapshot,
  ConsoleGroup,
  ConsoleParticipant,
  ConsoleParticipantsResponse,
} from '@/lib/console/types';
import { formatGroupStatusLabel, formatGroupTypeLabel } from '@/lib/display';

interface GroupConsoleProps {
  groupId: string;
  userEmail: string;
  userDisplayName: string | null;
}

interface GroupDetailResponse {
  group: ConsoleGroup;
}

export function GroupConsole({ groupId, userEmail, userDisplayName }: GroupConsoleProps) {
  const [group, setGroup] = useState<ConsoleGroup | null>(null);
  const [participants, setParticipants] = useState<ConsoleParticipant[]>([]);
  const [exclusions, setExclusions] = useState<ConsoleExclusionsSnapshot | null>(null);
  const [exclusionsRevision, setExclusionsRevision] = useState(0);
  const [issuedLinks, setIssuedLinks] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const apiBase = `/api/groups/${encodeURIComponent(groupId)}`;

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([
      requestJson<GroupDetailResponse>(apiBase, { signal: controller.signal }),
      requestJson<ConsoleParticipantsResponse>(`${apiBase}/participants`, {
        signal: controller.signal,
      }),
      requestJson<ConsoleExclusionsSnapshot>(`${apiBase}/exclusions`, {
        signal: controller.signal,
      }),
    ])
      .then(([groupData, participantsData, exclusionsData]) => {
        if (controller.signal.aborted) return;
        setGroup(groupData.group);
        setParticipants(participantsData.participants);
        setExclusions(exclusionsData);
        setIssuedLinks({});
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (isUnauthenticatedError(error)) {
          redirectToSignIn(`/groups/${groupId}`);
          return;
        }
        if (
          error instanceof ApiClientError &&
          (error.info.status === 404 ||
            error.info.status === 400 ||
            error.info.code === 'INVALID_GROUP_ID')
        ) {
          setNotFound(true);
          return;
        }
        setPageError(
          getErrorMessage(
            error,
            'We could not load this celebration right now. Please try again.',
          ),
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [apiBase, groupId, reloadKey]);

  async function refreshGroup(): Promise<void> {
    try {
      const data = await requestJson<GroupDetailResponse>(apiBase);
      setGroup(data.group);
      setRefreshError(null);
    } catch (error) {
      if (isUnauthenticatedError(error)) {
        redirectToSignIn(`/groups/${groupId}`);
        return;
      }
      setRefreshError(
        getErrorMessage(error, 'We could not refresh the celebration details.'),
      );
    }
  }

  async function refreshExclusions(): Promise<void> {
    try {
      const data = await requestJson<ConsoleExclusionsSnapshot>(`${apiBase}/exclusions`);
      setExclusions(data);
      setExclusionsRevision((revision) => revision + 1);
      setRefreshError(null);
    } catch (error) {
      if (isUnauthenticatedError(error)) {
        redirectToSignIn(`/groups/${groupId}`);
        return;
      }
      setRefreshError(getErrorMessage(error, 'We could not refresh the exclusion rules.'));
    }
  }

  async function refreshAll(): Promise<void> {
    try {
      const [groupData, participantsData, exclusionsData] = await Promise.all([
        requestJson<GroupDetailResponse>(apiBase),
        requestJson<ConsoleParticipantsResponse>(`${apiBase}/participants`),
        requestJson<ConsoleExclusionsSnapshot>(`${apiBase}/exclusions`),
      ]);
      setGroup(groupData.group);
      setParticipants(participantsData.participants);
      setExclusions(exclusionsData);
      setExclusionsRevision((revision) => revision + 1);
      setRefreshError(null);
    } catch (error) {
      if (isUnauthenticatedError(error)) {
        redirectToSignIn(`/groups/${groupId}`);
        return;
      }
      setRefreshError(getErrorMessage(error, 'We could not refresh this celebration.'));
    }
  }

  function clearIssuedLink(participantId: string) {
    setIssuedLinks((current) => {
      if (!(participantId in current)) return current;
      const next = { ...current };
      delete next[participantId];
      return next;
    });
  }

  function handleCreated(participant: ConsoleParticipant, inviteUrl: string) {
    setParticipants((current) => [...current, participant]);
    setIssuedLinks((current) => ({ ...current, [participant.id]: inviteUrl }));
  }

  function handleUpdated(participant: ConsoleParticipant) {
    const previous = participants.find((item) => item.id === participant.id);
    setParticipants((current) =>
      current.map((item) => (item.id === participant.id ? participant : item)),
    );
    if (previous && previous.participatesInDraw !== participant.participatesInDraw) {
      void refreshExclusions();
    }
  }

  function handleRemoved(participantId: string) {
    setParticipants((current) => current.filter((item) => item.id !== participantId));
    clearIssuedLink(participantId);
    void refreshExclusions();
  }

  function handleLinkIssued(participantId: string, inviteUrl: string) {
    setIssuedLinks((current) => ({ ...current, [participantId]: inviteUrl }));
  }

  function handleLinkCleared(participantId: string) {
    clearIssuedLink(participantId);
  }

  function handleGroupUpdated(updated: ConsoleGroup) {
    setGroup(updated);
  }

  function handleExclusionsSaved(snapshot: ConsoleExclusionsSnapshot) {
    setExclusions(snapshot);
    setGroup((current) => (current ? { ...current, excludeMode: snapshot.excludeMode } : current));
  }

  const linkItems: IssuedLinkItem[] =
    group && exclusions
      ? participants
          .filter((participant) => Boolean(issuedLinks[participant.id]))
          .map((participant) => ({
            participantId: participant.id,
            participantName: participant.name,
            inviteUrl: issuedLinks[participant.id]!,
          }))
      : [];

  return (
    <div className="app-page console-page">
      <AppHeader
        userEmail={userEmail}
        userDisplayName={userDisplayName}
        backHref="/dashboard"
        backLabel="Dashboard"
      />
      <main className="app-main console-main">
        {loading ? (
          <div className="console-state-card" role="status">
            <h1>Loading celebration…</h1>
            <p>Fetching the group console and its current settings.</p>
          </div>
        ) : notFound ? (
          <div className="console-state-card">
            <span className="dashboard-state-icon" aria-hidden="true">
              <AlertTriangle size={22} />
            </span>
            <h1>Celebration not found</h1>
            <p>
              This celebration does not exist or is not available for your account.
            </p>
            <Link className="app-button app-button-primary" href="/dashboard">
              Back to dashboard
            </Link>
          </div>
        ) : pageError || !group || !exclusions ? (
          <div className="console-state-card" role="alert">
            <span className="dashboard-state-icon" aria-hidden="true">
              <AlertTriangle size={22} />
            </span>
            <h1>We couldn&apos;t load this celebration</h1>
            <p>{pageError ?? 'The celebration details could not be loaded.'}</p>
            <div className="console-form-actions">
              <button
                type="button"
                className="app-button app-button-primary"
                onClick={() => {
                  setLoading(true);
                  setPageError(null);
                  setNotFound(false);
                  setReloadKey((key) => key + 1);
                }}
              >
                <RefreshCw size={15} aria-hidden="true" />
                Try again
              </button>
              <Link className="app-button app-button-secondary" href="/dashboard">
                Back to dashboard
              </Link>
            </div>
          </div>
        ) : (
          <>
            <section className="console-top">
              <div>
                <span className="app-kicker">Group console</span>
                <h1>{group.title}</h1>
                <div className="console-top-meta">
                  <span className={`status-badge status-${group.status}`}>
                    {formatGroupStatusLabel(group.status)}
                  </span>
                  <span className="type-badge">{formatGroupTypeLabel(group.type)}</span>
                  <span className="console-top-occasion">{group.occasion}</span>
                </div>
              </div>
              <Link className="app-button app-button-secondary app-button-sm" href="/dashboard">
                All celebrations
              </Link>
            </section>

            {refreshError ? (
              <div className="app-alert app-alert-error" role="alert">
                <span>{refreshError}</span>
                <button
                  type="button"
                  className="app-button app-button-secondary app-button-sm"
                  onClick={() => void refreshAll()}
                >
                  <RefreshCw size={14} aria-hidden="true" />
                  Refresh
                </button>
              </div>
            ) : null}

            {linkItems.length > 0 ? (
              <IssuedLinksCard links={linkItems} onDismiss={clearIssuedLink} />
            ) : null}

            <div className="console-grid">
              <div className="console-column console-column-main">
                <ParticipantsCard
                  group={group}
                  participants={participants}
                  onCreated={handleCreated}
                  onUpdated={handleUpdated}
                  onRemoved={handleRemoved}
                  onLinkIssued={handleLinkIssued}
                  onLinkCleared={handleLinkCleared}
                  onRefreshGroup={refreshGroup}
                />
                <ExclusionsCard
                  key={exclusionsRevision}
                  group={group}
                  participants={participants}
                  snapshot={exclusions}
                  onSaved={handleExclusionsSaved}
                  onRefreshGroup={refreshGroup}
                />
                <DrawCard
                  group={group}
                  participants={participants}
                  onChanged={refreshAll}
                />
              </div>

              <aside className="console-column console-column-side">
                <GroupSettingsCard group={group} onUpdated={handleGroupUpdated} />
                <ArchiveCard group={group} onArchived={refreshAll} />
                <section className="console-card console-privacy-card">
                  <h2>
                    <ShieldCheck size={18} aria-hidden="true" />
                    Privacy by design
                  </h2>
                  <p>
                    Organiser screens never show who drew whom. Participants accept invitations
                    privately, and this console only displays invitation status — never secret
                    assignments, wish lists, reservations, or participant email addresses.
                  </p>
                </section>
              </aside>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
