'use client';

import { useEffect, useState } from 'react';
import type {
  GiverWishlistProjection,
  OwnerWishlistItemProjection,
  OwnerWishlistProjection,
} from '@/lib/validation/schemas';

interface ApiErrorPayload {
  error?: {
    code?: string;
    message?: string;
    fieldErrors?: Record<string, string[]>;
  };
}

interface PeerSummary {
  id: string;
  name: string;
}

function formatPriceMinor(priceMinor: number | null, currency: string): string | null {
  if (priceMinor === null) return null;
  try {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: currency || 'INR',
      maximumFractionDigits: 2,
    }).format(priceMinor / 100);
  } catch {
    return `${currency || 'INR'} ${(priceMinor / 100).toFixed(2)}`;
  }
}

function parsePriceToMinor(raw: string): { ok: true; value: number | null } | { ok: false } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: null };
  const numeric = Number(trimmed);
  if (!Number.isFinite(numeric) || numeric < 0) {
    return { ok: false };
  }
  const minor = Math.round(numeric * 100);
  if (minor > 50_000_000) {
    return { ok: false };
  }
  return { ok: true, value: minor };
}

function extractApiErrorMessage(payload: ApiErrorPayload | null, fallback: string): string {
  const fieldErrors = payload?.error?.fieldErrors;
  if (fieldErrors) {
    const firstFieldMessage = Object.values(fieldErrors).flat()[0];
    if (firstFieldMessage) return firstFieldMessage;
  }
  return payload?.error?.message ?? fallback;
}

export function RecipientWishlistView({
  token,
  wishlist,
  currency,
  isArchived = false,
}: {
  token?: string;
  wishlist: GiverWishlistProjection;
  currency: string;
  isArchived?: boolean;
}) {
  const [reservationOverrides, setReservationOverrides] = useState<
    Record<string, { isReserved: boolean; reservedByMe: boolean }>
  >({});
  const [pendingItemId, setPendingItemId] = useState<string | null>(null);
  const [reservationError, setReservationError] = useState<string | null>(null);

  async function handleReservationAction(itemId: string, action: 'create' | 'delete') {
    if (!token || isArchived) return;
    setPendingItemId(itemId);
    setReservationError(null);

    try {
      const response = await fetch(`/api/invitation/reservations/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, itemId }),
      });
      const payload = (await response.json().catch(() => null)) as
        { itemId?: string; isReserved?: boolean; reservedByMe?: boolean } | ApiErrorPayload | null;

      if (
        !response.ok ||
        !payload ||
        !('isReserved' in payload) ||
        typeof payload.isReserved !== 'boolean'
      ) {
        setReservationError(
          extractApiErrorMessage(
            payload as ApiErrorPayload | null,
            action === 'create'
              ? 'Unable to reserve this gift.'
              : 'Unable to cancel this reservation.',
          ),
        );
        return;
      }

      setReservationOverrides((prev) => ({
        ...prev,
        [itemId]: {
          isReserved: payload.isReserved ?? false,
          reservedByMe: payload.reservedByMe ?? false,
        },
      }));
    } catch {
      setReservationError('Network error while updating gift reservation.');
    } finally {
      setPendingItemId(null);
    }
  }

  return (
    <div className="invite-wishlist-card" data-testid="recipient-wishlist">
      <div className="invite-wishlist-header">
        <div>
          <p className="invite-wishlist-eyebrow">{wishlist.participantName}&rsquo;s wish list</p>
          <h3 className="invite-wishlist-title">{wishlist.title}</h3>
        </div>
      </div>

      {reservationError ? (
        <div className="app-alert app-alert-error" role="alert">
          {reservationError}
        </div>
      ) : null}

      {wishlist.items.length === 0 ? (
        <p className="invite-wishlist-empty">
          {wishlist.participantName} hasn&rsquo;t added any wish list items yet.
        </p>
      ) : (
        <ul className="invite-wishlist-items">
          {wishlist.items.map((item) => {
            const formattedPrice = formatPriceMinor(item.priceMinor, currency);
            const effectiveStatus = reservationOverrides[item.id] ?? {
              isReserved: item.isReserved,
              reservedByMe: item.reservedByMe,
            };
            const isBusy = pendingItemId === item.id;

            return (
              <li key={item.id} className="invite-wishlist-item">
                <div className="invite-wishlist-item-main">
                  <span className="invite-wishlist-item-title">{item.title}</span>
                  {formattedPrice ? (
                    <span className="invite-wishlist-item-price">{formattedPrice}</span>
                  ) : null}
                </div>
                {item.notes ? <p className="invite-wishlist-item-notes">{item.notes}</p> : null}
                <div className="invite-wishlist-item-footer">
                  {item.url ? (
                    <a
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="invite-wishlist-item-link"
                    >
                      View link
                    </a>
                  ) : (
                    <span />
                  )}

                  <div className="invite-wishlist-item-actions">
                    {effectiveStatus.isReserved ? (
                      <span
                        className={
                          effectiveStatus.reservedByMe
                            ? 'invite-reservation-badge invite-reservation-badge-mine'
                            : 'invite-reservation-badge'
                        }
                      >
                        {effectiveStatus.reservedByMe ? 'Reserved by you' : 'Already reserved'}
                      </span>
                    ) : null}

                    {!isArchived && token ? (
                      effectiveStatus.isReserved ? (
                        effectiveStatus.reservedByMe ? (
                          <button
                            type="button"
                            className="app-button app-button-secondary"
                            onClick={() => handleReservationAction(item.id, 'delete')}
                            disabled={isBusy}
                          >
                            {isBusy ? 'Cancelling…' : 'Cancel reservation'}
                          </button>
                        ) : null
                      ) : (
                        <button
                          type="button"
                          className="app-button app-button-primary"
                          onClick={() => handleReservationAction(item.id, 'create')}
                          disabled={isBusy}
                        >
                          {isBusy ? 'Reserving…' : 'Reserve gift'}
                        </button>
                      )
                    ) : null}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function OwnWishlistSection({
  token,
  isArchived,
  currency,
}: {
  token: string;
  isArchived: boolean;
  currency: string;
}) {
  const [wishlist, setWishlist] = useState<OwnerWishlistProjection | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [titleDraft, setTitleDraft] = useState('');
  const [savingTitle, setSavingTitle] = useState(false);

  const [newTitle, setNewTitle] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [newPrice, setNewPrice] = useState('');
  const [newNotes, setNewNotes] = useState('');
  const [addingItem, setAddingItem] = useState(false);

  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editUrl, setEditUrl] = useState('');
  const [editPrice, setEditPrice] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [savingItem, setSavingItem] = useState(false);

  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function loadOwnWishlist() {
      try {
        const response = await fetch('/api/invitation/wishlist/get', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token }),
        });
        const payload = (await response.json().catch(() => null)) as
          { wishlist?: OwnerWishlistProjection } | ApiErrorPayload | null;

        if (cancelled) return;

        if (!response.ok || !payload || !('wishlist' in payload) || !payload.wishlist) {
          setLoadError(
            extractApiErrorMessage(payload as ApiErrorPayload | null, 'Unable to load wish list.'),
          );
          return;
        }

        setWishlist(payload.wishlist);
        setTitleDraft(payload.wishlist.title);
      } catch {
        if (!cancelled) {
          setLoadError('Network error while loading your wish list.');
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    void loadOwnWishlist();
    return () => {
      cancelled = true;
    };
  }, [token]);

  async function handleSaveTitle(event: React.FormEvent) {
    event.preventDefault();
    if (isArchived || !titleDraft.trim()) return;
    setSavingTitle(true);
    setActionError(null);
    setActionSuccess(null);

    try {
      const response = await fetch('/api/invitation/wishlist/update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, title: titleDraft.trim() }),
      });
      const payload = (await response.json().catch(() => null)) as
        { wishlist?: OwnerWishlistProjection } | ApiErrorPayload | null;

      if (!response.ok || !payload || !('wishlist' in payload) || !payload.wishlist) {
        setActionError(
          extractApiErrorMessage(payload as ApiErrorPayload | null, 'Unable to update title.'),
        );
        return;
      }

      setWishlist(payload.wishlist);
      setTitleDraft(payload.wishlist.title);
      setActionSuccess('Wish list title updated.');
    } catch {
      setActionError('Network error while updating your wish list title.');
    } finally {
      setSavingTitle(false);
    }
  }

  async function handleAddItem(event: React.FormEvent) {
    event.preventDefault();
    if (isArchived || !newTitle.trim()) return;

    const parsedPrice = parsePriceToMinor(newPrice);
    if (!parsedPrice.ok) {
      setActionError('Enter a valid non-negative price.');
      return;
    }

    setAddingItem(true);
    setActionError(null);
    setActionSuccess(null);

    try {
      const response = await fetch('/api/invitation/wishlist/items/add', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token,
          title: newTitle.trim(),
          url: newUrl.trim() ? newUrl.trim() : null,
          priceMinor: parsedPrice.value,
          notes: newNotes.trim() ? newNotes.trim() : null,
        }),
      });
      const payload = (await response.json().catch(() => null)) as
        { wishlist?: OwnerWishlistProjection } | ApiErrorPayload | null;

      if (!response.ok || !payload || !('wishlist' in payload) || !payload.wishlist) {
        setActionError(
          extractApiErrorMessage(payload as ApiErrorPayload | null, 'Unable to add item.'),
        );
        return;
      }

      setWishlist(payload.wishlist);
      setNewTitle('');
      setNewUrl('');
      setNewPrice('');
      setNewNotes('');
      setActionSuccess('Item added to your wish list.');
    } catch {
      setActionError('Network error while adding item.');
    } finally {
      setAddingItem(false);
    }
  }

  function startEditing(item: OwnerWishlistItemProjection) {
    setEditingItemId(item.id);
    setEditTitle(item.title);
    setEditUrl(item.url ?? '');
    setEditPrice(item.priceMinor !== null ? String(item.priceMinor / 100) : '');
    setEditNotes(item.notes ?? '');
    setActionError(null);
    setActionSuccess(null);
  }

  async function handleSaveEdit(event: React.FormEvent, itemId: string) {
    event.preventDefault();
    if (isArchived || !editTitle.trim()) return;

    const parsedPrice = parsePriceToMinor(editPrice);
    if (!parsedPrice.ok) {
      setActionError('Enter a valid non-negative price.');
      return;
    }

    setSavingItem(true);
    setActionError(null);
    setActionSuccess(null);

    try {
      const response = await fetch('/api/invitation/wishlist/items/update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token,
          itemId,
          title: editTitle.trim(),
          url: editUrl.trim() ? editUrl.trim() : null,
          priceMinor: parsedPrice.value,
          notes: editNotes.trim() ? editNotes.trim() : null,
        }),
      });
      const payload = (await response.json().catch(() => null)) as
        { wishlist?: OwnerWishlistProjection } | ApiErrorPayload | null;

      if (!response.ok || !payload || !('wishlist' in payload) || !payload.wishlist) {
        setActionError(
          extractApiErrorMessage(payload as ApiErrorPayload | null, 'Unable to update item.'),
        );
        return;
      }

      setWishlist(payload.wishlist);
      setEditingItemId(null);
      setActionSuccess('Wish list item updated.');
    } catch {
      setActionError('Network error while updating item.');
    } finally {
      setSavingItem(false);
    }
  }

  async function handleDeleteItem(itemId: string) {
    if (isArchived) return;
    setSavingItem(true);
    setActionError(null);
    setActionSuccess(null);

    try {
      const response = await fetch('/api/invitation/wishlist/items/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, itemId }),
      });
      const payload = (await response.json().catch(() => null)) as
        { wishlist?: OwnerWishlistProjection } | ApiErrorPayload | null;

      if (!response.ok || !payload || !('wishlist' in payload) || !payload.wishlist) {
        setActionError(
          extractApiErrorMessage(payload as ApiErrorPayload | null, 'Unable to delete item.'),
        );
        return;
      }

      setWishlist(payload.wishlist);
      if (editingItemId === itemId) {
        setEditingItemId(null);
      }
      setActionSuccess('Item removed from your wish list.');
    } catch {
      setActionError('Network error while removing item.');
    } finally {
      setSavingItem(false);
    }
  }

  return (
    <section className="invite-wishlist-section" data-testid="own-wishlist-section">
      <div className="invite-wishlist-header">
        <div>
          <p className="invite-wishlist-eyebrow">Your wish list</p>
          <h2 className="invite-wishlist-heading">{wishlist?.title ?? 'My wish list'}</h2>
        </div>
        {wishlist ? (
          <span className="invite-wishlist-count">{wishlist.items.length} / 50 items</span>
        ) : null}
      </div>

      {loading ? <p className="invite-wishlist-status">Loading your wish list…</p> : null}
      {loadError ? (
        <div className="app-alert app-alert-error" role="alert">
          {loadError}
        </div>
      ) : null}
      {actionError ? (
        <div className="app-alert app-alert-error" role="alert">
          {actionError}
        </div>
      ) : null}
      {actionSuccess ? (
        <p className="invite-wishlist-success" role="status">
          {actionSuccess}
        </p>
      ) : null}

      {wishlist ? (
        <>
          <form onSubmit={handleSaveTitle} className="invite-wishlist-title-form">
            <label htmlFor="own-wishlist-title" className="sr-only">
              Wish list title
            </label>
            <input
              id="own-wishlist-title"
              type="text"
              className="app-input"
              maxLength={80}
              value={titleDraft}
              onChange={(event) => setTitleDraft(event.target.value)}
              disabled={isArchived || savingTitle}
              placeholder="My wish list"
            />
            <button
              type="submit"
              className="app-button app-button-secondary"
              disabled={isArchived || savingTitle || !titleDraft.trim()}
            >
              {savingTitle ? 'Saving…' : 'Save title'}
            </button>
          </form>

          {wishlist.items.length === 0 ? (
            <p className="invite-wishlist-empty">
              Add gift ideas, links, or notes to help your Secret Santa.
            </p>
          ) : (
            <ul className="invite-wishlist-items">
              {wishlist.items.map((item) => {
                const formattedPrice = formatPriceMinor(item.priceMinor, currency);
                if (editingItemId === item.id) {
                  return (
                    <li key={item.id} className="invite-wishlist-item">
                      <form
                        onSubmit={(event) => handleSaveEdit(event, item.id)}
                        className="invite-wishlist-item-form"
                      >
                        <input
                          type="text"
                          className="app-input"
                          maxLength={160}
                          required
                          value={editTitle}
                          onChange={(event) => setEditTitle(event.target.value)}
                          placeholder="Gift idea title"
                          aria-label="Edit item title"
                        />
                        <div className="invite-wishlist-item-form-row">
                          <input
                            type="url"
                            className="app-input"
                            maxLength={2048}
                            value={editUrl}
                            onChange={(event) => setEditUrl(event.target.value)}
                            placeholder="https://example.com/item (optional)"
                            aria-label="Edit item link"
                          />
                          <input
                            type="number"
                            className="app-input"
                            min="0"
                            step="0.01"
                            value={editPrice}
                            onChange={(event) => setEditPrice(event.target.value)}
                            placeholder="Price (optional)"
                            aria-label="Edit item price"
                          />
                        </div>
                        <textarea
                          className="app-textarea"
                          maxLength={500}
                          rows={2}
                          value={editNotes}
                          onChange={(event) => setEditNotes(event.target.value)}
                          placeholder="Size, colour, or notes (optional)"
                          aria-label="Edit item notes"
                        />
                        <div className="invite-wishlist-item-actions">
                          <button
                            type="submit"
                            className="app-button app-button-primary"
                            disabled={savingItem}
                          >
                            {savingItem ? 'Saving…' : 'Save item'}
                          </button>
                          <button
                            type="button"
                            className="app-button app-button-secondary"
                            onClick={() => setEditingItemId(null)}
                            disabled={savingItem}
                          >
                            Cancel
                          </button>
                        </div>
                      </form>
                    </li>
                  );
                }

                return (
                  <li key={item.id} className="invite-wishlist-item">
                    <div className="invite-wishlist-item-main">
                      <span className="invite-wishlist-item-title">{item.title}</span>
                      {formattedPrice ? (
                        <span className="invite-wishlist-item-price">{formattedPrice}</span>
                      ) : null}
                    </div>
                    {item.notes ? <p className="invite-wishlist-item-notes">{item.notes}</p> : null}
                    <div className="invite-wishlist-item-footer">
                      {item.url ? (
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="invite-wishlist-item-link"
                        >
                          View link
                        </a>
                      ) : (
                        <span />
                      )}
                      {!isArchived ? (
                        <div className="invite-wishlist-item-actions">
                          <button
                            type="button"
                            className="app-button app-button-secondary"
                            onClick={() => startEditing(item)}
                            disabled={savingItem}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="app-button app-button-secondary"
                            onClick={() => handleDeleteItem(item.id)}
                            disabled={savingItem}
                          >
                            Remove
                          </button>
                        </div>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {!isArchived && wishlist.items.length < 50 ? (
            <form onSubmit={handleAddItem} className="invite-wishlist-item-form">
              <h3 className="invite-wishlist-subheading">Add a wish list item</h3>
              <input
                type="text"
                className="app-input"
                maxLength={160}
                required
                value={newTitle}
                onChange={(event) => setNewTitle(event.target.value)}
                placeholder="Gift idea title"
                aria-label="New item title"
              />
              <div className="invite-wishlist-item-form-row">
                <input
                  type="url"
                  className="app-input"
                  maxLength={2048}
                  value={newUrl}
                  onChange={(event) => setNewUrl(event.target.value)}
                  placeholder="https://example.com/item (optional)"
                  aria-label="New item link"
                />
                <input
                  type="number"
                  className="app-input"
                  min="0"
                  step="0.01"
                  value={newPrice}
                  onChange={(event) => setNewPrice(event.target.value)}
                  placeholder="Price (optional)"
                  aria-label="New item price"
                />
              </div>
              <textarea
                className="app-textarea"
                maxLength={500}
                rows={2}
                value={newNotes}
                onChange={(event) => setNewNotes(event.target.value)}
                placeholder="Size, colour, or notes (optional)"
                aria-label="New item notes"
              />
              <div>
                <button
                  type="submit"
                  className="app-button app-button-primary"
                  disabled={addingItem || !newTitle.trim()}
                >
                  {addingItem ? 'Adding…' : 'Add item'}
                </button>
              </div>
            </form>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

export function WishlistOnlyBrowser({
  token,
  currency,
  isArchived = false,
}: {
  token: string;
  currency: string;
  isArchived?: boolean;
}) {
  const [peers, setPeers] = useState<PeerSummary[]>([]);
  const [loadingPeers, setLoadingPeers] = useState(true);
  const [selectedPeerId, setSelectedPeerId] = useState<string | null>(null);
  const [selectedWishlist, setSelectedWishlist] = useState<GiverWishlistProjection | null>(null);
  const [loadingWishlist, setLoadingWishlist] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function loadPeers() {
      setLoadingPeers(true);
      setErrorMessage(null);
      try {
        const response = await fetch('/api/invitation/wishlist/peers', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token }),
        });
        const payload = (await response.json().catch(() => null)) as
          { peers?: PeerSummary[] } | ApiErrorPayload | null;
        if (cancelled) return;

        if (!response.ok || !payload || !('peers' in payload) || !payload.peers) {
          setErrorMessage(
            extractApiErrorMessage(
              payload as ApiErrorPayload | null,
              'Unable to load participants.',
            ),
          );
          return;
        }

        setPeers(payload.peers);
      } catch {
        if (!cancelled) {
          setErrorMessage('Network error while loading group wish lists.');
        }
      } finally {
        if (!cancelled) {
          setLoadingPeers(false);
        }
      }
    }

    void loadPeers();
    return () => {
      cancelled = true;
    };
  }, [token]);

  async function handleSelectPeer(peerId: string) {
    setSelectedPeerId(peerId);
    setLoadingWishlist(true);
    setErrorMessage(null);
    try {
      const response = await fetch('/api/invitation/wishlist/recipient', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, recipientParticipantId: peerId }),
      });
      const payload = (await response.json().catch(() => null)) as
        { wishlist?: GiverWishlistProjection } | ApiErrorPayload | null;

      if (!response.ok || !payload || !('wishlist' in payload) || !payload.wishlist) {
        setErrorMessage(
          extractApiErrorMessage(payload as ApiErrorPayload | null, 'Unable to load wish list.'),
        );
        return;
      }

      setSelectedWishlist(payload.wishlist);
    } catch {
      setErrorMessage('Network error while loading wish list.');
    } finally {
      setLoadingWishlist(false);
    }
  }

  return (
    <section className="invite-wishlist-section" data-testid="wishlist-only-browser">
      <div className="invite-wishlist-header">
        <div>
          <p className="invite-wishlist-eyebrow">Group wish lists</p>
          <h2 className="invite-wishlist-heading">Browse participant wish lists</h2>
        </div>
      </div>

      {loadingPeers ? <p className="invite-wishlist-status">Loading participants…</p> : null}
      {errorMessage ? (
        <div className="app-alert app-alert-error" role="alert">
          {errorMessage}
        </div>
      ) : null}

      {!loadingPeers && peers.length === 0 ? (
        <p className="invite-wishlist-empty">No other participants have been added yet.</p>
      ) : (
        <div className="invite-peer-pills" role="group" aria-label="Participants">
          {peers.map((peer) => (
            <button
              key={peer.id}
              type="button"
              aria-pressed={selectedPeerId === peer.id}
              className={
                selectedPeerId === peer.id
                  ? 'app-button app-button-primary'
                  : 'app-button app-button-secondary'
              }
              onClick={() => handleSelectPeer(peer.id)}
              disabled={loadingWishlist}
            >
              {peer.name}
            </button>
          ))}
        </div>
      )}

      {loadingWishlist ? <p className="invite-wishlist-status">Loading wish list…</p> : null}
      {selectedWishlist && !loadingWishlist ? (
        <RecipientWishlistView
          token={token}
          wishlist={selectedWishlist}
          currency={currency}
          isArchived={isArchived}
        />
      ) : null}
    </section>
  );
}
