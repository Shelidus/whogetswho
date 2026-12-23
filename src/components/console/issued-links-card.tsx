'use client';

import { Check, Copy, KeyRound, X } from 'lucide-react';
import { useState } from 'react';

export interface IssuedLinkItem {
  participantId: string;
  participantName: string;
  inviteUrl: string;
}

interface IssuedLinksCardProps {
  links: IssuedLinkItem[];
  onDismiss: (participantId: string) => void;
}

export function IssuedLinksCard({ links, onDismiss }: IssuedLinksCardProps) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);

  if (links.length === 0) return null;

  async function copyLink(item: IssuedLinkItem) {
    const key = `${item.participantId}:${item.inviteUrl}`;
    setCopyError(null);
    try {
      if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
        throw new Error('Clipboard unavailable.');
      }
      await navigator.clipboard.writeText(item.inviteUrl);
      setCopiedKey(key);
    } catch {
      setCopiedKey(null);
      setCopyError('Copying failed. Select the link and copy it manually.');
    }
  }

  return (
    <section className="console-card issued-links-card" aria-labelledby="issued-links-heading">
      <div className="console-card-head">
        <div>
          <h2 id="issued-links-heading">
            <KeyRound size={18} aria-hidden="true" />
            One-time invitation links
          </h2>
          <p>
            Copy a link now and share it privately with that participant. These links are kept
            only in this tab&apos;s memory, are never saved to browser storage, and disappear
            when you refresh, sign out, or leave this page.
          </p>
        </div>
      </div>

      {copyError ? (
        <div className="app-alert app-alert-error" role="alert">
          {copyError}
        </div>
      ) : null}

      <ul className="issued-link-list">
        {links.map((item) => {
          const key = `${item.participantId}:${item.inviteUrl}`;
          const copied = copiedKey === key;
          return (
            <li className="issued-link-item" key={item.participantId}>
              <div className="issued-link-person">{item.participantName}</div>
              <div className="issued-link-row">
                <code className="issued-link-url">{item.inviteUrl}</code>
                <div className="issued-link-actions">
                  <button
                    type="button"
                    className="app-button app-button-primary app-button-sm"
                    onClick={() => copyLink(item)}
                  >
                    {copied ? (
                      <Check size={14} aria-hidden="true" />
                    ) : (
                      <Copy size={14} aria-hidden="true" />
                    )}
                    {copied ? 'Copied' : 'Copy link'}
                  </button>
                  <button
                    type="button"
                    className="app-button app-button-ghost app-button-sm"
                    onClick={() => {
                      setCopiedKey(null);
                      onDismiss(item.participantId);
                    }}
                    aria-label={`Hide link for ${item.participantName}`}
                  >
                    <X size={14} aria-hidden="true" />
                    Hide
                  </button>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
