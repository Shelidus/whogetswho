'use client';

import { Gift, LayoutDashboard, LogIn, LogOut } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { requestJson } from '@/lib/api-client';

export interface AppHeaderProps {
  userEmail?: string;
  userDisplayName?: string | null;
  backHref?: string;
  backLabel?: string;
  showDashboardLink?: boolean;
  showSignInLink?: boolean;
}

function getUserLabel(userDisplayName: string | null | undefined, userEmail: string): string {
  const name = userDisplayName?.trim();
  return name || userEmail;
}

export function AppHeader({
  userEmail,
  userDisplayName,
  backHref,
  backLabel,
  showDashboardLink = false,
  showSignInLink = false,
}: AppHeaderProps) {
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);

  async function handleSignOut() {
    if (signingOut) return;
    setSigningOut(true);
    setSignOutError(null);
    try {
      await requestJson('/api/auth/logout', { method: 'POST' });
      // Hard navigation clears all in-memory invitation links and client state.
      window.location.replace('/sign-in');
    } catch {
      setSignOutError('Sign out failed. Please try again.');
      setSigningOut(false);
    }
  }

  return (
    <header className="app-header">
      <div className="app-header-inner">
        <div className="app-header-left">
          <Link className="app-brand" href="/" aria-label="MerryMeet home">
            <span className="app-brand-mark" aria-hidden="true">
              <Gift size={20} strokeWidth={2.2} />
            </span>
            <span className="app-brand-name">
              Merry<span>Meet</span>
            </span>
          </Link>
          {backHref ? (
            <Link className="app-header-link" href={backHref}>
              {backLabel ?? 'Back'}
            </Link>
          ) : null}
          {showDashboardLink ? (
            <Link className="app-header-link" href="/dashboard">
              <LayoutDashboard size={15} aria-hidden="true" /> Dashboard
            </Link>
          ) : null}
        </div>

        <div className="app-header-right">
          {userEmail ? (
            <>
              <span className="app-user-chip" title={userEmail}>
                {getUserLabel(userDisplayName, userEmail)}
              </span>
              <button
                type="button"
                className="app-button app-button-secondary app-button-sm"
                onClick={handleSignOut}
                disabled={signingOut}
              >
                <LogOut size={15} aria-hidden="true" />
                {signingOut ? 'Signing out…' : 'Sign out'}
              </button>
            </>
          ) : null}
          {!userEmail && showSignInLink ? (
            <Link className="app-button app-button-secondary app-button-sm" href="/sign-in">
              <LogIn size={15} aria-hidden="true" /> Sign in
            </Link>
          ) : null}
        </div>
      </div>
      {signOutError ? (
        <div className="app-header-error" role="alert">
          {signOutError}
        </div>
      ) : null}
    </header>
  );
}
