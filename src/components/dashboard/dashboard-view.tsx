'use client';

import { ArrowRight, CalendarDays, Gift, Plus, RefreshCw, Users } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { AppHeader } from '@/components/app-header';
import {
  getErrorMessage,
  isUnauthenticatedError,
  redirectToSignIn,
  requestJson,
} from '@/lib/api-client';
import type {
  ConsoleGroupListResponse,
  ConsoleGroupListItem,
} from '@/lib/console/types';
import {
  formatBudgetLabel,
  formatDateTimeLabel,
  formatEventDateLabel,
  formatGroupStatusLabel,
  formatGroupTypeLabel,
} from '@/lib/display';

const PAGE_LIMIT = 20;

interface DashboardViewProps {
  userEmail: string;
  userDisplayName: string | null;
}

type Pagination = ConsoleGroupListResponse['pagination'];

export function DashboardView({ userEmail, userDisplayName }: DashboardViewProps) {
  const [groups, setGroups] = useState<ConsoleGroupListItem[] | null>(null);
  const [pagination, setPagination] = useState<Pagination | null>(null);
  const [page, setPage] = useState(1);
  const [reloadKey, setReloadKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    requestJson<ConsoleGroupListResponse>(
      `/api/groups?page=${page}&limit=${PAGE_LIMIT}`,
      { signal: controller.signal },
    )
      .then((data) => {
        if (controller.signal.aborted) return;
        setGroups(data.groups);
        setPagination(data.pagination);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        if (isUnauthenticatedError(err)) {
          redirectToSignIn('/dashboard');
          return;
        }
        setError(
          getErrorMessage(
            err,
            'We could not load your celebrations right now. Please try again.',
          ),
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [page, reloadKey]);

  function handleRetry() {
    setLoading(true);
    setError(null);
    setReloadKey((key) => key + 1);
  }

  function handlePageChange(nextPage: number) {
    setLoading(true);
    setError(null);
    setPage(nextPage);
  }

  const totalPages = pagination?.totalPages ?? 0;
  const totalGroups = pagination?.total ?? groups?.length ?? 0;

  return (
    <div className="app-page dashboard-page">
      <AppHeader userEmail={userEmail} userDisplayName={userDisplayName} />
      <main className="app-main dashboard-main">
        <section className="dashboard-hero">
          <div>
            <span className="app-kicker">Organiser dashboard</span>
            <h1>Your celebrations</h1>
            <p className="dashboard-lead">
              Manage participants, exclusions, draws, and private invitation links for every
              celebration you organise.
            </p>
          </div>
          <Link className="app-button app-button-primary" href="/create">
            <Plus size={16} aria-hidden="true" />
            Create a celebration
          </Link>
        </section>

        {error ? (
          <div className="app-alert app-alert-error dashboard-alert" role="alert">
            <span>{error}</span>
            <button
              type="button"
              className="app-button app-button-secondary app-button-sm"
              onClick={handleRetry}
              disabled={loading}
            >
              <RefreshCw size={14} aria-hidden="true" />
              Try again
            </button>
          </div>
        ) : null}

        {loading || groups === null ? (
          <div className="dashboard-state-card" role="status">
            <span className="dashboard-state-icon" aria-hidden="true">
              <Gift size={22} />
            </span>
            <h2>Loading your celebrations…</h2>
            <p>Fetching the celebrations you organise.</p>
          </div>
        ) : groups.length === 0 ? (
          <div className="dashboard-state-card">
            <span className="dashboard-state-icon" aria-hidden="true">
              <Gift size={22} />
            </span>
            <h2>No celebrations yet</h2>
            <p>
              Start a celebration to add participants, set fair exclusions, and create private
              invitation links.
            </p>
            <Link className="app-button app-button-primary" href="/create">
              <Plus size={16} aria-hidden="true" />
              Create your first celebration
            </Link>
          </div>
        ) : (
          <>
            <div className="dashboard-list-head">
              <h2>
                {totalGroups} {totalGroups === 1 ? 'celebration' : 'celebrations'}
              </h2>
              {loading ? (
                <span className="dashboard-refreshing" role="status">
                  Refreshing…
                </span>
              ) : null}
            </div>

            <div className="dashboard-grid">
              {groups.map((group) => {
                const eventDate = formatEventDateLabel(group.eventDate);
                const budget = formatBudgetLabel(group.budgetMinor, group.currency);
                const updated = formatDateTimeLabel(group.updatedAt);
                return (
                  <article className="dashboard-card" key={group.id}>
                    <div className="dashboard-card-top">
                      <div className="dashboard-card-badges">
                        <span className={`status-badge status-${group.status}`}>
                          {formatGroupStatusLabel(group.status)}
                        </span>
                        <span className="type-badge">{formatGroupTypeLabel(group.type)}</span>
                      </div>
                      {updated ? (
                        <span className="dashboard-card-updated">Updated {updated}</span>
                      ) : null}
                    </div>
                    <h2 className="dashboard-card-title">{group.title}</h2>
                    <p className="dashboard-card-occasion">{group.occasion}</p>
                    <dl className="dashboard-card-meta">
                      <div>
                        <dt>
                          <CalendarDays size={14} aria-hidden="true" />
                          Event date
                        </dt>
                        <dd>{eventDate ?? 'Not set'}</dd>
                      </div>
                      <div>
                        <dt>
                          <Users size={14} aria-hidden="true" />
                          Participants
                        </dt>
                        <dd>
                          {group.participantCount}{' '}
                          {group.participantCount === 1 ? 'person' : 'people'}
                        </dd>
                      </div>
                      <div>
                        <dt>
                          <Gift size={14} aria-hidden="true" />
                          Gift budget
                        </dt>
                        <dd>{budget ?? 'Not set'}</dd>
                      </div>
                    </dl>
                    <div className="dashboard-card-foot">
                      <Link
                        className="app-button app-button-secondary app-button-sm"
                        href={`/groups/${group.id}`}
                      >
                        Open console
                        <ArrowRight size={15} aria-hidden="true" />
                      </Link>
                    </div>
                  </article>
                );
              })}
            </div>

            {totalPages > 1 ? (
              <nav className="dashboard-pagination" aria-label="Celebration pages">
                <button
                  type="button"
                  className="app-button app-button-secondary app-button-sm"
                  onClick={() => handlePageChange(Math.max(1, page - 1))}
                  disabled={loading || page <= 1}
                >
                  Previous
                </button>
                <span>
                  Page {page} of {totalPages}
                </span>
                <button
                  type="button"
                  className="app-button app-button-secondary app-button-sm"
                  onClick={() => handlePageChange(Math.min(totalPages, page + 1))}
                  disabled={loading || page >= totalPages}
                >
                  Next
                </button>
              </nav>
            ) : null}
          </>
        )}
      </main>
    </div>
  );
}
