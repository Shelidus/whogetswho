# Group & Participant Management API

**Status (Phase 5C M2):** The metadata-only group routes and the organiser participant-management and invitation-token rotation routes in this document are implemented. Exclusion, draw/redraw, invite/join, reveal, and wishlist routes described in `docs/architecture.md` are **proposed** for later Phase 5C/5D milestones and are not implemented. M1/M2 made no database schema changes, migrations, auth/OTP implementation changes, or matching-engine changes.

**Verification boundary:** M2 unit tests use handler/store fakes plus a fake transaction wrapper whose first read throws. They cover handler contracts, validation, projections, token hashing, and transaction-wrapper failure propagation only. Live PostgreSQL query execution, rollback after a partial write, group-row `FOR UPDATE` locking under concurrency, and schema constraints remain unverified in this workspace; migrations have not been applied.

All implemented endpoints require the existing `ss_session` cookie. Mutating requests also pass the shared Origin/Referer and Fetch Metadata policy. Errors use `{ error: { code, message, fieldErrors? } }`; internal database details, emails, and token material are not returned.

## Canonical shared contracts

These rules live in `src/lib/validation/schemas.ts` and are shared with the creation wizard:

| Field | Canonical rule |
|---|---|
| `title` | Required, trimmed, 1–64 characters |
| Participant/organiser name | Required, trimmed, 1–32 characters; duplicate participant names are rejected case-insensitively after trimming within a group |
| Participant email | Optional on create; valid email up to 320 characters, trimmed and lowercased. PATCH accepts `null` to clear it. Emails are stored but never returned by organiser endpoints (use `hasEmail`) |
| `participatesInDraw` | Boolean; defaults to `true` on create and may be changed to `false` for any participant, including the organiser |
| Participant count | A group can hold at most 500 participants including the organiser; participant creation is rejected beyond that cap. Minimum sizes for drawing are enforced by later draw/validation workflows, not by roster creation |
| `occasion` | Required, trimmed, exactly one of the 11 researched presets: `Secret Santa`, `Christmas`, `New Year's Eve`, `Diwali`, `World Children's Day`, `Valentine's Day`, `Raksha Bandhan`, `Eid`, `Mother's Day`, `Father's Day`, `Other` |
| `eventDate` | Real calendar date in `YYYY-MM-DD` format when supplied. The metadata API keeps `null`/omitted for backward compatibility; the canonical wizard completion contract requires a real non-null date |
| `budgetMinor` | Optional integer `0–5,000,000` paise (₹50,000) or `null`; this is the group budget cap. Wishlist item prices use a separate ₹5,00,000 cap |
| `description` | Trimmed, non-empty, 1–2,048 characters when supplied; `null`/omitted remains accepted by the metadata API. The wizard requires a non-empty invitation message |
| `excludeMode` | `none` or `manual`; defaults to `none`. `previous_draw` is retained only in the database enum and is rejected by API/domain schemas. `wishlist_only` groups must use `none` |
| Exclusion rules | Canonical `{ giverId, excludedId, direction }` with `direction: "mutual" \| "one_way"` (default `mutual`); `participantIds` identifies the active drawing set on the validation endpoint |

### Exclusion mapping contract

- `mutual` expands to two directed persistence rows `(giver_id, excluded_receiver_id)`; `one_way` expands to one row.
- Reconstruction collapses reciprocal directed rows into one canonical `mutual` rule and leaves unpaired rows as `one_way`.
- Duplicate rules (including reversed mutual pairs), overlapping mutual/one-way rules, duplicate directed rows, unknown/missing participant IDs, and self-exclusions are rejected.
- Exclusions require at least 4 active drawing participants and are forbidden for `wishlist_only` groups.
- Pure helpers: `src/lib/validation/exclusions.ts` (`validateExclusionRules`, `expandExclusionRules`, `reconstructExclusionRules`, `canonicalizeExclusionRules`).

## Create a group

`POST /api/groups` — **Existing**

| Field | Type | Rules |
|---|---|---|
| `title` | string | Required, trimmed, 1–64 chars |
| `type` | `draw` or `wishlist_only` | Optional; defaults to `draw` |
| `occasion` | string | Required; one of the 11 presets above |
| `eventDate` | `YYYY-MM-DD` or `null` | Optional; must be a real calendar date when supplied |
| `budgetMinor` | integer or `null` | Optional; 0–5,000,000 paise (₹50,000) |
| `currency` | 3-letter currency code | Optional; defaults to `INR`, normalized uppercase |
| `description` | string or `null` | Optional; non-empty and up to 2,048 chars when supplied; stored in the existing `groups.message` column |
| `excludeMode` | `none` or `manual` | Optional; defaults to `none`; `wishlist_only` groups must use `none` |

`organiserUserId`, group `status`, participants, exclusions, assignments, and database IDs are not accepted from the request. Organiser identity comes only from the verified session. Creation transactionally inserts one `open` group and returns `201` with `{ group, participantCount: 0 }`.

The current schema stores one optional `budgetMinor`, not minimum and maximum budget values. `occasion` is stored as the preset-name string; there is no separate event-type table or slug column. Group creation remains metadata-only; participants are managed through the participant endpoints below.

## List groups

`GET /api/groups?page=1&limit=20` — **Existing**

Only groups owned by the authenticated organiser are returned. `page` defaults to 1; `limit` defaults to 20 and must be 1–100. Groups are ordered newest first, with ID as a deterministic tie-breaker. Each group includes `participantCount`.

Response shape: `{ groups: [], pagination: { page, limit, total, totalPages } }`.

## Get group details

`GET /api/groups/{groupId}` — **Existing**

The group ID must be a UUID. Only the organiser can access the detail response. Unknown and other-organiser groups both return `404 GROUP_NOT_FOUND`. The participant projection contains ID, display name, draw-participation flag, organiser flag, invite status, and creation time; it excludes participant email addresses and invite token hashes. Secret assignment rows are never queried or serialized.

## Update group

`PATCH /api/groups/{groupId}` — **Existing**

Accepts a non-empty subset of the mutable metadata: `title`, `occasion`, `eventDate`, `budgetMinor`, `currency`, `description`, and `excludeMode`. `id`, `organiserUserId`, `type`, `status`, draw timestamps, and participant fields are immutable here. Only `draft` and `open` groups are editable. A drawn or archived group returns `409 GROUP_NOT_EDITABLE`; an inaccessible group returns `404`.

The same canonical limits apply. A `wishlist_only` group cannot be switched to `manual` exclusions; the service returns `400 GROUP_INVALID_SETTINGS`. `previous_draw` is rejected by schema validation.

## Archive group

`POST /api/groups/{groupId}/archive` — **Existing**

Archives an owned group without deleting group, participant, assignment, or other historical rows. Repeated archive requests succeed idempotently and return `{ status: "archived", alreadyArchived: true }` after the first transition.

There is deliberately no `DELETE /api/groups/{groupId}` route. Existing architecture rules prioritize historical integrity and explicitly provide archival; they do not authorize permanent deletion.

## Participant management

All participant endpoints are organiser-only and group-scoped. Unknown groups and groups owned by another organiser both return `404 GROUP_NOT_FOUND`. For editable (`draft`/`open`) groups, a participant ID from another group is treated as missing with `404 PARTICIPANT_NOT_FOUND`; for drawn/archived groups, the lifecycle `409 GROUP_NOT_EDITABLE` check can take precedence before participant lookup. Mutating requests enforce same-origin/CSRF protection.

### Lifecycle rules

- Roster create/update/delete are allowed only while the group status is `draft` or `open`. Drawn and archived groups are read-only for roster changes and return `409 GROUP_NOT_EDITABLE`; redraw confirmation belongs to the later draw/redraw milestone.
- Listing participants is read-only and allowed for any owned group status, including drawn and archived.
- Invitation-token rotation is allowed for any non-archived group (`draft`, `open`, or `drawn`), so a leaked invite link can be invalidated without changing assignments. Archived groups return `409 GROUP_NOT_EDITABLE`.
- Participants created through the API are always non-organiser records; `isOrganiser` is not accepted in create or update input. The organiser participant, when present, may be listed, updated (including opting out with `participatesInDraw: false`), and have its token rotated, but cannot be deleted.

### Safe participant projection

Every endpoint that returns a participant uses this projection:

```json
{
  "id": "uuid",
  "name": "Alice",
  "hasEmail": true,
  "participatesInDraw": true,
  "isOrganiser": false,
  "inviteStatus": "pending",
  "createdAt": "2026-12-22T12:00:00.000Z"
}
```

`email`, `inviteTokenHash`, `userId`, `revealedAt`, and assignment data are never returned by organiser endpoints. `hasEmail` is the only email metadata exposed. List ordering is deterministic by `createdAt` ascending, then `id`.

### Invitation-token semantics

- Raw invitation tokens are 256-bit cryptographically random base64url values. Only `HMAC-SHA256(INVITE_TOKEN_SECRET, "token:invite:" + token)` is persisted in `participants.invite_token_hash`; raw tokens are never stored or logged.
- Creation and rotation generate a new token using `src/lib/auth/tokens.ts` and return the raw token only inside the constructed `inviteUrl` (`<appOrigin>/i/<token>`), so the organiser can share it. `NEXT_PUBLIC_APP_URL` is validated as an `http`/`https` origin with no credentials, path, query, or fragment, and the URL is built with the standard `URL` API. Token hashes are never returned.
- Rotation replaces the stored hash through a single transaction-backed update, intended to immediately invalidate the previous invitation URL while leaving other participants unaffected. PostgreSQL transaction/rollback behavior is implemented in the Drizzle store but not yet verified against a live database.
- No email is sent and no `send-invite` route exists in M2; delivery remains a later proposed operation.

### List participants

`GET /api/groups/{groupId}/participants` — **Existing**

Returns `200 { participants: [...], participantCount }` using the safe projection. Includes participants in every status for an owned group. Invalid group IDs return `400 INVALID_GROUP_ID`.

### Add participant

`POST /api/groups/{groupId}/participants` — **Existing**

Accepts a strict JSON object; unknown fields (including `isOrganiser`, token fields, or assignment fields) are rejected.

| Field | Type | Rules |
|---|---|---|
| `name` | string | Required, trimmed, 1–32 chars; unique within the group case-insensitively after trimming |
| `email` | string or `null` | Optional; valid email up to 320 chars, normalized lowercase |
| `participatesInDraw` | boolean | Optional; defaults to `true` |

A token is generated and its hash is written with the participant insert inside the Drizzle store's transaction. The cap of 500 participants includes the organiser. Duplicate names and cap violations return `400 VALIDATION_ERROR` with field errors. A missing/foreign group returns `404 GROUP_NOT_FOUND`; a drawn/archived group returns `409 GROUP_NOT_EDITABLE`.

Success: `201 { participant, inviteUrl }`. If the insert throws, the store's transaction wrapper is designed to roll back so no participant or partial token state persists; actual PostgreSQL rollback after a partial write remains unverified here. Generic `500 INTERNAL_ERROR` responses never include database or token details.

### Update participant

`PATCH /api/groups/{groupId}/participants/{participantId}` — **Existing**

Accepts a non-empty strict subset of `{ name?, email?, participatesInDraw? }`, with the same canonical name/email rules as create. `email: null` clears the stored email. Unknown fields (including `isOrganiser`) are rejected. A name change is checked against siblings case-insensitively after trimming.

Success: `200 { participant }` using the safe projection. The invitation token is not changed by a profile update. Missing/foreign participants return `404 PARTICIPANT_NOT_FOUND`; duplicate names return `400 VALIDATION_ERROR`; drawn/archived groups return `409 GROUP_NOT_EDITABLE`.

### Remove participant

`DELETE /api/groups/{groupId}/participants/{participantId}` — **Existing**

Returns `204` with an empty body and `Cache-Control: private, no-store`. Only allowed for `draft` or `open` groups. The organiser participant returns `409 PARTICIPANT_ORGANISER_PROTECTED`. As a defensive integrity guard, a participant referenced by any assignment returns `409 PARTICIPANT_HAS_ASSIGNMENTS` and is not removed. Existing database foreign keys cascade cleanup of exclusion rows that reference the removed participant. Missing/foreign participants return `404 PARTICIPANT_NOT_FOUND`; drawn/archived groups return `409 GROUP_NOT_EDITABLE`.

### Rotate invitation token

`POST /api/groups/{groupId}/participants/{participantId}/rotate-token` — **Existing**

Auth and CSRF protected; request body is unused (clients may send `{}`). Generates a new token, replaces the stored hash through a transaction-backed update, and returns `200 { inviteUrl }` — no other fields. Once replaced, the previous invitation URL no longer verifies. Works for draft, open, and drawn groups, including the organiser participant; archived groups return `409 GROUP_NOT_EDITABLE`; missing/foreign participants return `404 PARTICIPANT_NOT_FOUND`.

### Verification boundary

M2 unit tests exercise the HTTP handlers and service with a fake participant store, plus a fake transaction wrapper whose first read throws. They verify handler/validation contracts, token hashing, and transaction-wrapper entry/failure propagation only. Live PostgreSQL queries, rollback after a mid-transaction write or constraint failure, group-row `FOR UPDATE` locking under concurrent mutations, and schema constraints remain unverified until migrations are applied and integration tests are run.

## Error statuses

| Status | Meaning |
|---|---|
| `400` | Invalid JSON/UUID, malformed pagination, immutable field, invalid type/settings combination, duplicate participant name, participant cap reached, or Zod validation failure |
| `401` | Missing/invalid session |
| `403` | Cross-origin mutation rejected |
| `404` | Group/participant missing, or group/participant not owned by the authenticated organiser (generic codes: `GROUP_NOT_FOUND`, `PARTICIPANT_NOT_FOUND`) |
| `409` | Group lifecycle state disallows the operation, or a protected/assigned participant cannot be removed (`GROUP_NOT_EDITABLE`, `PARTICIPANT_ORGANISER_PROTECTED`, `PARTICIPANT_HAS_ASSIGNMENTS`) |
| `500` | Generic internal failure; database details, emails, and token material are not exposed |

## Not included in this API phase

Participant invitation email delivery (`send-invite`), exclusion rule CRUD/feasibility checks, join links, draw/redraw, reveals, wish lists, and dashboard/group UI remain **proposed** contracts in `docs/architecture.md` and are not implemented. The generated schema migrations were not applied; live PostgreSQL integration and browser E2E testing remain pending until configured infrastructure is available.
