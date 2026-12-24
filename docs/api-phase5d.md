# Phase 5D Contracts — Private Assignment Reveal, Wishlists & Anonymous Gift Reservations

> **Status (Phase 5D.4):** All Phase 5D capabilities — `POST /api/invitation/reveal` (5D.2), participant wishlist endpoints (`POST /api/invitation/wishlist/{get,update,items/add,items/update,items/delete,recipient,peers}`, 5D.3), anonymous gift reservation endpoints (`POST /api/invitation/reservations/{create,delete}`, 5D.4), and atomic redraw reservation cleanup — are **implemented** (`src/lib/reservations/*`, `src/app/api/invitation/reservations/*`, `src/lib/groups/draw-drizzle-store.ts`, `src/components/invitations/wishlist-panel.tsx`).

---

## 1. Invitation Token Security & Transport Invariants

- All Phase 5D participant endpoints preserve the M6 **`/i#<token>` fragment mechanism**:
  - Raw tokens live only in the URL fragment on the client, are stripped immediately from `window.location.hash`, and are transmitted **exclusively inside `POST` JSON bodies** (`{ token, ... }`).
  - Raw tokens must **never** appear in URL paths, query strings, server access logs, application logs, database columns, or error responses.
  - Server lookup hashes the submitted token with `hashInviteToken(token, INVITE_TOKEN_SECRET)`.
- Every Phase 5D endpoint enforces:
  - Same-origin/CSRF check (`isSameOriginRequest`).
  - Strict JSON body parsing via `readBoundedJsonBody` (unknown fields rejected).
  - Token-HMAC-keyed rate limiting via `consumeRateLimit`.
  - `Cache-Control: private, no-store` on all responses.

---

## 2. Privacy & Authorization Matrix

### Actions by Role

| Action | Organiser (`/dashboard`, `/groups/[id]`, `/api/groups/*`) | Pending Participant (`inviteStatus = 'pending'`) | Joined Participant (`inviteStatus = 'joined' \| 'opened_reveal'`) | Draw Participant (`participatesInDraw = true`) | Non-Draw Participant (`participatesInDraw = false`) |
|---|---|---|---|---|---|
| **Assignment reveal** (`POST /api/invitation/reveal`) | **Forbidden** via organiser APIs; only allowed via their own `/i#<token>` if they are also a joined draw participant | **Blocked** (`409 INVITATION_NOT_ACCEPTED` — must accept first) | **Allowed** (if `type = 'draw'`, `status = 'drawn'`, and `participatesInDraw = true`); idempotent, preserves first `revealedAt` | **Allowed** once joined & group is `drawn` | **Blocked** (`409 PARTICIPANT_NOT_IN_DRAW`) |
| **Own wishlist management** (`get`, `update`, `items/*`) | **Not via organiser APIs**; only their own wishlist via their own `/i#<token>` | **Allowed** (unless group is `archived`) | **Allowed** (unless group is `archived`) | **Allowed** (unless group is `archived`) | **Allowed** (unless group is `archived`) |
| **View another's wishlist** (`recipient/get`) | **Forbidden** (cannot view participants' wishlists via organiser endpoints) | **Blocked** (`409 INVITATION_NOT_ACCEPTED`) | **Scoped**: in `draw` groups, **only** their assigned recipient after draw; in `wishlist_only` groups, any other participant in the same group | **Scoped** (`draw`: assigned recipient only after draw; `wishlist_only`: any other group member) | **Scoped** (`draw`: **Blocked** `409 PARTICIPANT_NOT_IN_DRAW`; `wishlist_only`: any other group member) |
| **Gift reservation** (`reservations/create`) | **Forbidden** via organiser APIs | **Blocked** (`409 INVITATION_NOT_ACCEPTED`) | **Scoped** to authorised visible recipient wishlist; **self-reservation blocked** (`403 CANNOT_RESERVE_OWN_WISHLIST`) | **Scoped** (`draw`: assigned recipient only; `wishlist_only`: any other group member) | **Scoped** (`draw`: **Blocked**; `wishlist_only`: any other group member) |
| **Reservation cancellation** (`reservations/delete`) | **Forbidden** | **Blocked** (`409 INVITATION_NOT_ACCEPTED`) | **Allowed only** for reservations created by **themselves** (`reservedByParticipantId === self.id`) | **Allowed** for own reservations | **Allowed** for own reservations (`wishlist_only` groups) |

### Fields Never Exposed by Role

| Role | Fields That Must NEVER Be Exposed |
|---|---|
| **Organiser** (organiser dashboard / `/api/groups/*`) | `assignments` rows, `giverId`/`receiverId` mappings, participant `email` addresses, `inviteTokenHash`, raw invite tokens (after initial create/rotate), `wishlists`/`wishlist_items`, `gift_reservations`, `reservedByParticipantId`. |
| **Wishlist Owner** (own `/api/invitation/wishlist/*`) | `isReserved`, `reservedByMe`, `reservedByParticipantId`, reservation timestamps, or any indication of whether/who reserved their items; other participants' `assignments`. |
| **Gift Giver / Participant** (`/api/invitation/reveal`, `recipient/get`, `reservations/*`) | `reservedByParticipantId`, other participants' `assignments`, other participants' `email` addresses, `inviteTokenHash`, or wishlists of non-assigned participants in `draw` groups. |

---

## 3. Database Schema & Migration Review

**Conclusion: No database migration is required for Phase 5D.**

Inspection of `src/lib/db/schema.ts` and migrations `0000`–`0004` confirms:
1. **`wishlists`**: Already enforces `participant_id UNIQUE` (`wishlists_participant_id_unique`, `ON DELETE CASCADE`), `group_id` (`ON DELETE CASCADE`), `title` (`DEFAULT 'My wish list' NOT NULL`), and `updated_at`.
2. **`wishlist_items`**: Already enforces `wishlist_id` (`ON DELETE CASCADE`), `CHECK (price_minor IS NULL OR price_minor >= 0)` (`wishlist_items_price_positive`), `url`, `notes`, `sort_order`, and `created_at`.
3. **`gift_reservations`**: Already enforces `item_id UNIQUE` (`gift_reservations_item_id_unique`, `ON DELETE CASCADE`) guaranteeing at most one reservation per item atomically under PostgreSQL unique constraint enforcement, and `reserved_by_participant_id` (`ON DELETE CASCADE`).
4. **Same-group integrity & self-reservation guard**: Enforced inside locked Drizzle transactions by joining `wishlist_items -> wishlists -> participants` and verifying `wishlist.groupId === caller.groupId` and `wishlist.participantId !== caller.id`.
5. **Redraw reservation cleanup**: In Milestone 5D.4, `redrawGroup` (`src/lib/groups/draw-drizzle-store.ts`) will atomically delete all `gift_reservations` for items belonging to wishlists in `groupId` inside the same `FOR UPDATE`-locked redraw transaction. No DDL change is needed.

---

## 4. Phase 5D API Contracts (Proposed for 5D.2–5D.4)

Shared Zod schemas live in `src/lib/validation/schemas.ts`.

### A. Private Assignment Reveal (`POST /api/invitation/reveal`)
- **Request**: `assignmentRevealSchema` — strict `{ token }` (2 KiB cap).
- **Preconditions**:
  1. Valid `token` → `404 INVITATION_NOT_FOUND` if missing/replaced.
  2. `group.type === 'draw'` → `400 GROUP_INVALID_SETTINGS` for `wishlist_only`.
  3. `group.status !== 'archived'` → `409 GROUP_NOT_EDITABLE`.
  4. `group.status === 'drawn'` → `409 GROUP_NOT_DRAWN` if not yet drawn.
  5. `participant.inviteStatus !== 'pending'` → `409 INVITATION_NOT_ACCEPTED` (must accept first).
  6. `participant.participatesInDraw === true` → `409 PARTICIPANT_NOT_IN_DRAW` if opted out.
- **Behavior**:
  - Locks participant row `FOR UPDATE`.
  - Reads **only** `assignments WHERE group_id = participant.groupId AND giver_id = participant.id`.
  - Sets `inviteStatus = 'opened_reveal'` and `revealedAt = existing ?? now` (**idempotent; preserves original `revealedAt`**).
  - Loads assigned recipient's `id`, `name`, and `wishlist` (empty items array if recipient has not created a wishlist yet) with `isReserved` and `reservedByMe` booleans.
- **Response (`200`)**: `assignmentRevealResponseSchema`:
  ```json
  {
    "revealedAt": "2026-12-24T09:00:00.000Z",
    "recipient": {
      "id": "uuid",
      "name": "Sam",
      "wishlist": {
        "participantId": "uuid",
        "participantName": "Sam",
        "title": "My wish list",
        "updatedAt": "2026-12-24T08:00:00.000Z",
        "items": [
          {
            "id": "uuid",
            "title": "Pour-over kettle",
            "url": "https://example.com/kettle",
            "priceMinor": 250000,
            "notes": "Matte black",
            "sortOrder": 0,
            "createdAt": "2026-12-24T08:00:00.000Z",
            "isReserved": true,
            "reservedByMe": true
          }
        ]
      }
    }
  }
  ```

### B. Own Wishlist Retrieval & Title Update
- **`POST /api/invitation/wishlist/get`**
  - **Request**: `invitationTokenBodySchema` — strict `{ token }` (2 KiB cap).
  - **Preconditions**: Valid `token` (`404 INVITATION_NOT_FOUND`). Allowed for `pending`, `joined`, and `opened_reveal` participants in any non-archived group (read-only allowed in `archived` too).
  - **Behavior**: Finds or lazily initializes the participant's `wishlists` row (`title: 'My wish list'`). **Never** joins `gift_reservations`.
  - **Response (`200`)**: `{ wishlist: OwnerWishlistProjection }` (`id`, `title`, `updatedAt`, `items[]` with **no** `isReserved` / `reservedByMe` / `reservedByParticipantId`).
- **`POST /api/invitation/wishlist/update`**
  - **Request**: `wishlistUpdateSchema` — strict `{ token, title }` (`title` trimmed `1–80` chars).
  - **Preconditions**: Valid `token`; `group.status !== 'archived'` (`409 GROUP_NOT_EDITABLE`).
  - **Response (`200`)**: `{ wishlist: OwnerWishlistProjection }`.

### C. Own Wishlist Item CRUD
- **`POST /api/invitation/wishlist/items/add`**
  - **Request**: `wishlistItemCreateSchema` — strict `{ token, title, url?, priceMinor?, notes? }` (`title` `1–160`, `url` `http:`/`https:` only, `priceMinor` `0–50,000,000` paise, `notes` `0–500`).
  - **Preconditions**: Valid `token`; `group.status !== 'archived'` (`409 GROUP_NOT_EDITABLE`); item count `< MAX_WISHLIST_ITEMS_PER_LIST` (`50`, else `400 VALIDATION_ERROR`).
  - **Response (`201`)**: `{ item: OwnerWishlistItemProjection }`.
- **`POST /api/invitation/wishlist/items/update`**
  - **Request**: `wishlistItemUpdateSchema` — strict `{ token, itemId, title?, url?, priceMinor?, notes? }` (at least one mutable field).
  - **Preconditions**: Valid `token`; `group.status !== 'archived'` (`409 GROUP_NOT_EDITABLE`); `item` belongs to caller's own `wishlist` (`404 WISHLIST_ITEM_NOT_FOUND` otherwise).
  - **Response (`200`)**: `{ item: OwnerWishlistItemProjection }`.
- **`POST /api/invitation/wishlist/items/delete`**
  - **Request**: `wishlistItemDeleteSchema` — strict `{ token, itemId }`.
  - **Preconditions**: Same as update. Cascades any `gift_reservations` row via FK.
  - **Response (`200`)**: `{ deleted: true }`.

### D. Authorised Recipient Wishlist View & Peer Listing (`POST /api/invitation/wishlist/recipient`, `POST /api/invitation/wishlist/peers`)
- **`POST /api/invitation/wishlist/recipient`**
  - **Request**: `wishlistRecipientViewSchema` — strict `{ token, recipientParticipantId? }`.
  - **Authorization**:
    - `participant.inviteStatus !== 'pending'` → `409 INVITATION_NOT_ACCEPTED`.
    - In `draw` groups:
      - `group.status !== 'drawn'` (and not archived after draw) → `409 GROUP_NOT_DRAWN`.
      - `!participant.participatesInDraw` → `403 PARTICIPANT_NOT_IN_DRAW`.
      - Must match caller's assigned `receiverId` for the current `drawRound` (`recipientParticipantId` if provided must equal `receiverId`, else `403 FORBIDDEN_RECIPIENT`).
    - In `wishlist_only` groups:
      - `recipientParticipantId` is required (`400 RECIPIENT_REQUIRED` if omitted).
      - Target must be another participant in the **same `groupId`** (`target.id !== participant.id`, else `403 FORBIDDEN_RECIPIENT`).
  - **Response (`200`)**: `{ wishlist: GiverWishlistProjection }` (in 5D.3, `isReserved: false` and `reservedByMe: false` without querying `gift_reservations`; **never** exposes `reservedByParticipantId` or participant emails).
- **`POST /api/invitation/wishlist/peers`**
  - **Request**: `invitationTokenBodySchema` — strict `{ token }`.
  - **Authorization**: `participant.inviteStatus !== 'pending'` (`409 INVITATION_NOT_ACCEPTED`); `group.type === 'wishlist_only'` (`409 UNSUPPORTED_GROUP_MODE` for `draw` groups).
  - **Response (`200`)**: `{ peers: Array<{ id, name }> }` (other participants in the same `groupId`, no emails or token hashes).

### E. Anonymous Gift Reservation & Cancellation
- **`POST /api/invitation/reservations/create`**
  - **Request**: `giftReservationCreateSchema` — strict `{ token, itemId }`.
  - **Preconditions**:
    1. Valid `token`; `group.status !== 'archived'` (`409 GROUP_NOT_EDITABLE`).
    2. `participant.inviteStatus !== 'pending'` (`409 INVITATION_NOT_ACCEPTED`).
    3. Item exists in the **same `groupId`** (`404 WISHLIST_ITEM_NOT_FOUND` if missing/foreign).
    4. Target is **not** caller's own item (`403 CANNOT_RESERVE_OWN_WISHLIST`).
    5. In `draw` groups: `group.status === 'drawn'`, `participant.participatesInDraw`, and target `wishlist.participantId === assignedReceiverId` (`403 FORBIDDEN_WISHLIST_ACCESS` otherwise).
  - **Behavior**: Inserts into `gift_reservations`; unique constraint on `item_id` maps duplicate races to `409 ITEM_ALREADY_RESERVED`.
  - **Response (`201`)**: `{ itemId, isReserved: true, reservedByMe: true }`.
- **`POST /api/invitation/reservations/delete`**
  - **Request**: `giftReservationDeleteSchema` — strict `{ token, itemId }`.
  - **Preconditions**: Valid `token`; `group.status !== 'archived'` (`409 GROUP_NOT_EDITABLE`); `participant.inviteStatus !== 'pending'` (`409 INVITATION_NOT_ACCEPTED`); deletes only `WHERE item_id = itemId AND reserved_by_participant_id = participant.id` (`404 RESERVATION_NOT_FOUND` if not reserved by caller).
  - **Response (`200`)**: `{ itemId, isReserved: false, reservedByMe: false }`.
