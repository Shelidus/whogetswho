# Group & Participant Management API

**Status (Phase 5C M6):** Metadata-only group routes, organiser participant-management and invitation-token rotation routes, stateless public exclusion feasibility validation, organiser exclusion read/replacement/feasibility routes (`GET`/`PUT /api/groups/{groupId}/exclusions`), atomic wizard completion (`POST /api/groups/complete`), organiser draw/redraw routes (`POST /api/groups/{groupId}/draw` and `/redraw`), accountless invitation resolution/acceptance (`POST /api/invitation/resolve` and `/accept`), and optional rotate-then-send invitation email delivery (`POST /api/groups/{groupId}/participants/{participantId}/send-invite`) are implemented. The existing metadata-only `POST /api/groups` route keeps its contract and response shape unchanged. Open-join (`/api/join`), reveal, and wishlist routes described in `docs/architecture.md` remain **proposed/deferred** for later milestones. M5 added `drizzle/0003_add_group_draw_round.sql` and M6 added `drizzle/0004_add_invite_deliveries.sql` (`invite_deliveries` metadata-only table); neither migration has been applied to a live database.

**Verification boundary:** M2–M6 unit tests (`357` tests across `33` files) use handler/service/store fakes plus fake transaction wrappers. `npm run typecheck`, `npm run lint`, and `npm run build` pass. Playwright E2E (`tests/e2e/m6-flows.spec.ts` + `tests/e2e/health.spec.ts` with `PLAYWRIGHT_BASE_URL=http://localhost:3000`) passed `10` tests, **skipped `2`**, and failed `0` across desktop and mobile Chromium; the `2` skipped tests are the authenticated `/dashboard` and `/groups/[id]` scenarios requiring `PLAYWRIGHT_TEST_SESSION_COOKIE` backed by a migrated PostgreSQL test database. Live PostgreSQL query execution, migration application, rollback after a partial write, row-lock concurrency, and real email delivery remain unverified.

All organiser endpoints require the existing `ss_session` cookie. The public exclusion-validation endpoint deliberately requires no session. All mutating requests pass the shared Origin/Referer and Fetch Metadata policy. Errors use `{ error: { code, message, fieldErrors? } }` except successful feasibility bodies and the direct `422` feasibility body documented below; internal database details, emails, token material, cross-group membership, assignment mappings, giver/receiver pairs, and assignment IDs are not returned.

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
| Exclusion rules | Canonical `{ giverId, excludedId, direction }` with `direction: "mutual" \| "one_way"` (default `mutual`); `participantIds` identifies the active drawing set on the validation endpoint. Request bodies are strict; at most 5,000 rules are accepted per request and raw JSON bodies are capped at 1 MiB |
| Group exclusion mode update | `PUT /exclusions` accepts only `none` or `manual`; `none` requires an empty `rules` array, while `manual` accepts an empty or non-empty array |
| Draw request | Strict empty JSON object `{}`; unknown fields including `notifyParticipants` are rejected |
| Redraw request | Strict JSON object `{ confirmReset: true }`; `confirmReset` must be the literal boolean `true`, and unknown fields including `notifyParticipants` are rejected |

### Exclusion mapping contract

- `mutual` expands to two directed persistence rows `(giver_id, excluded_receiver_id)`; `one_way` expands to one row.
- Reconstruction collapses reciprocal directed rows into one canonical `mutual` rule and leaves unpaired rows as `one_way`.
- Duplicate rules (including reversed mutual pairs), overlapping mutual/one-way rules, duplicate directed rows, unknown/missing participant IDs, and self-exclusions are rejected.
- Exclusions require at least 4 active drawing participants and are forbidden for `wishlist_only` groups.
- Pure helpers: `src/lib/validation/exclusions.ts` (`validateExclusionRules`, `expandExclusionRules`, `reconstructExclusionRules`, `canonicalizeExclusionRules`).
- Group-scoped persistence normalizes participant UUID rule IDs to lowercase before validation and uses `checkFeasibility()` (pure Hopcroft–Karp plus Hall bottleneck diagnostics). It never calls the assignment generation solver or reads/writes assignment rows.

## Validate exclusions (public)

`POST /api/groups/validate-exclusions` — **Existing**

Stateless feasibility pre-check for the creation wizard and exclusion editors. No session or cookie is required. Requests must be same-origin (Origin/Referer plus Fetch Metadata) and are rate-limited by client IP using the existing database fixed-window limiter: 60 requests per 60-second window by default (`EXCLUSION_VALIDATION_RATE_LIMIT` / `EXCLUSION_VALIDATION_RATE_WINDOW_SECONDS`). The bucket key uses `TRUSTED_PROXY_HOPS`-aware client IP extraction; deployments without trusted proxy configuration fall back to a shared `unknown` bucket. This protects the CPU-bounded feasibility check from abuse without calling persistence or assignment generation.

Request body (strict JSON object):

| Field | Type | Rules |
|---|---|---|
| `participantIds` | string[] | Unique opaque IDs, trimmed, 1–64 chars each, 3–500 entries |
| `exclusions` | array | Defaults to `[]`; at most 5,000 rules |
| `exclusions[].giverId` | string | Non-empty, trimmed, 1–64 chars; must be in `participantIds` and differ from `excludedId` |
| `exclusions[].excludedId` | string | Non-empty, trimmed, 1–64 chars; must be in `participantIds` |
| `exclusions[].direction` | `mutual` or `one_way` | Optional; defaults to `mutual` |

Opaque local IDs (for example wizard-local IDs) are preserved and returned verbatim in diagnostics; the endpoint does not require UUIDs. Duplicate rule pairs, overlapping mutual/one-way rules, exclusions with fewer than 4 participants, and unknown participant IDs are rejected with `400 VALIDATION_ERROR` and field errors. Malformed JSON returns `400 INVALID_JSON`; oversized bodies return `400 VALIDATION_ERROR`.

Responses include `Cache-Control: private, no-store`:

- `200 { feasible: true }` when a complete valid draw exists.
- `422 { feasible: false, reason, code?, bottleneck? }` when infeasible. `reason` is a safe human-readable explanation; optional `code`/`bottleneck` come from the pure feasibility result (for example Hall witness IDs that the caller supplied). Internal counts and assignment data are not exposed.
- `429 RATE_LIMITED` with `Retry-After` seconds (and `retryAfterSeconds` in the body) when the window limit is exceeded.
- `403 FORBIDDEN_ORIGIN` for cross-origin requests (checked before consuming rate-limit quota).
- Generic `500 INTERNAL_ERROR` on unexpected failures without database/internal details.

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

The current schema stores one optional `budgetMinor`, not minimum and maximum budget values. `occasion` is stored as the preset-name string; there is no separate event-type table or slug column. Group creation remains metadata-only; participants are managed through the participant endpoints below. The wizard uses the separate atomic completion route below instead of this metadata-only route.

## Complete a group atomically (wizard)

`POST /api/groups/complete` — **Existing (M4)**

Requires the authenticated `ss_session` cookie and same-origin/CSRF protection. Every response includes `Cache-Control: private, no-store`. The request body is a strict JSON object with a 1 MiB streaming limit (oversized bodies return `400 VALIDATION_ERROR` with a `_root` field error); malformed JSON returns `400 INVALID_JSON`. Unknown fields are rejected.

| Field | Type | Rules |
|---|---|---|
| `type` | `draw` or `wishlist_only` | Required |
| `title` | string | Required, trimmed, 1–64 characters |
| `occasion` | string | Required; one of the 11 presets |
| `eventDate` | string | Required; real non-null calendar date in `YYYY-MM-DD` format |
| `budgetMinor` | integer | Required; `0–5,000,000` paise (₹50,000) |
| `currency` | 3-letter code | Optional; defaults to `INR`, normalized uppercase |
| `description` | string | Required; trimmed, non-empty invitation message, max 2,048 characters; stored in `groups.message` |
| `excludeMode` | `none` or `manual` | Required; `previous_draw` rejected; `wishlist_only` requires `none` |
| `exclusionDirection` | `mutual` or `one_way` | Required |
| `participants` | array | 3–500 named participants including the organiser, counted once; strict participant objects |
| `participants[].clientId` | string | Required local opaque ID, trimmed, 1–64 characters, unique within the request |
| `participants[].name` | string | Required, trimmed, 1–32 characters; duplicate names are rejected case-insensitively after trimming |
| `participants[].email` | string or `null` | Optional for non-organisers; normalized lowercase. **Any `email` field on the organiser is rejected** because the organiser email is derived from the session |
| `participants[].participatesInDraw` | boolean | Required |
| `participants[].isOrganiser` | boolean | Required; exactly one participant must be `true` |
| `exclusions` | array | Defaults to `[]`; max 5,000 canonical rules; strict rule objects |
| `exclusions[].giverId` / `excludedId` | string | Must reference active (`participatesInDraw: true`) submitted participant `clientId`s and differ from each other |
| `exclusions[].direction` | `mutual` or `one_way` | Optional in a rule; defaults to `mutual` |

Additional validation rules:

- `draw` groups require at least 3 active drawing participants; exclusions require at least 4 active drawing participants.
- `wishlist_only` groups require `excludeMode: none` and an empty `exclusions` array.
- `excludeMode: none` requires an empty `exclusions` array.
- Duplicate rules (including reversed mutual pairs), overlapping mutual/one-way rules, duplicate directed rows, unknown/inactive participant references, and self-exclusions are rejected.

Behavior and persistence:

- Organiser identity (`userId`) and email come solely from the authenticated session; non-organiser participants receive `userId: null` and their optional supplied email or `null`.
- The pure `checkFeasibility()` helper runs for `draw` groups **before** token generation or database writes. Infeasible requests return the direct M3-style `422 { feasible: false, reason, code?, bottleneck? }` body and perform no writes or token generation. `generateAssignments()` is never called and `src/lib/matching/**` is unchanged.
- Server-side participant UUIDs are generated and mapped from `clientId`; exclusions are mapped to server UUIDs via `expandExclusionRules()`.
- Every participant, including the organiser, receives a fresh invitation token through `createInviteToken()`/`hashInviteToken()` using the validated `NEXT_PUBLIC_APP_URL` origin. Only token hashes are persisted; raw tokens exist only as one-time `inviteUrl` values (`<appOrigin>/i/<token>`) in the successful response. Tokens are never logged, persisted in browser storage, or placed in history or error responses. No emails or invitations are sent; token rotation is the recovery path if the response is lost.
- One Drizzle transaction inserts the group (`status: open`, session organiser ID, metadata, final `excludeMode`), inserts the organiser participant, inserts the remaining participants, and chunk-inserts expanded manual exclusions with `source: manual`. There is no independent API sequence.

Success: `201` with:

```json
{
  "group": { "id": "uuid", "type": "draw", "status": "open", "title": "...", "occasion": "...", "eventDate": "2026-12-25", "budgetMinor": 200000, "currency": "INR", "description": "...", "excludeMode": "manual", "drawnAt": null, "createdAt": "...", "updatedAt": "..." },
  "participants": [
    { "id": "uuid", "clientId": "organiser", "name": "Alex", "participatesInDraw": true, "isOrganiser": true, "inviteStatus": "pending", "createdAt": "...", "inviteUrl": "https://app.example/i/<token>" },
    { "id": "uuid", "clientId": "participant-1", "name": "Sam", "participatesInDraw": true, "isOrganiser": false, "inviteStatus": "pending", "createdAt": "...", "inviteUrl": "https://app.example/i/<token>" },
    { "id": "uuid", "clientId": "participant-2", "name": "Jordan", "participatesInDraw": true, "isOrganiser": false, "inviteStatus": "pending", "createdAt": "...", "inviteUrl": "https://app.example/i/<token>" }
  ],
  "participantCount": 3
}
```

The safe response omits `organiserUserId`, emails, `userId`, token hashes, assignments, and database internals. Error statuses are `400` (`INVALID_JSON`/`VALIDATION_ERROR`), `401 UNAUTHENTICATED`, `403 FORBIDDEN_ORIGIN`, `422` direct feasibility body, and generic `500 INTERNAL_ERROR` without database/token details.

**Client retry and duplicate risk:** M4 has no durable request-level idempotency key. The wizard keeps an in-flight guard and does not automatically retry ambiguous network, server, or malformed responses; it preserves the local draft and warns that the server may already have completed the group before the user retries. Users can rotate invitation tokens after a lost response to recover links. Duplicate group creation remains possible if a user explicitly resubmits after an ambiguous failure.

**M4 verification boundary:** Handler/service tests use an in-memory completion store, schema validation, token verification, and a mocked matching module to verify feasibility pre-checks, no token generation/writes on failure, transaction-call inputs, response privacy, and one-time token URLs. Store tests use fake Drizzle transaction/query stubs to verify single-transaction entry, insert order, manual exclusion expansion/chunking, returned projections, and error propagation. They do **not** prove live PostgreSQL rollback after a partial write, uniqueness constraints under concurrency, or browser E2E behavior.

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

When `excludeMode` is changed to `none`, the update transaction locks the owned group row and deletes manual exclusion rows for that group after confirming the group is editable (`draft`/`open`), alongside the metadata update. Preserved `previous_draw` rows and metadata-only/manual-mode updates are untouched. Non-editable or inaccessible groups return the existing `409`/`404` and perform no cleanup.

## Get group exclusions (organiser)

`GET /api/groups/{groupId}/exclusions` — **Existing (M6)**

Requires the authenticated `ss_session` cookie. Enforces group ownership (`groups.organiserUserId = auth.id`); missing or foreign groups return `404 GROUP_NOT_FOUND`, and invalid UUIDs return `400 INVALID_GROUP_ID`. Reads only `source = 'manual'` rows for the group and returns `200 { excludeMode, rules }` with canonical sorted rules and `Cache-Control: private, no-store`. Never exposes participant emails, tokens, or secret assignments.

## Replace group exclusions (organiser)

`PUT /api/groups/{groupId}/exclusions` — **Existing**

Organiser-only and owner-scoped; requires the session cookie and same-origin mutation protection. The group ID must be a UUID. Request body is a strict JSON object:

| Field | Type | Rules |
|---|---|---|
| `excludeMode` | `none` or `manual` | Required; `previous_draw` and other values are rejected |
| `rules` | array | Defaults to `[]`; at most 5,000 rules; must be empty when `excludeMode` is `none` |
| `rules[].giverId` | string | Non-empty, trimmed, 1–64 chars; normalized lowercase; must reference an active (`participatesInDraw = true`) participant in this group |
| `rules[].excludedId` | string | Non-empty, trimmed, 1–64 chars; normalized lowercase; must reference an active participant in this group and differ from `giverId` |
| `rules[].direction` | `mutual` or `one_way` | Optional; defaults to `mutual` |

Validation and lifecycle behavior:

- Unknown or foreign groups return `404 GROUP_NOT_FOUND`; invalid group IDs return `400 INVALID_GROUP_ID`.
- Only owned `draft` or `open` groups are editable; `drawn` and `archived` groups return `409 GROUP_NOT_EDITABLE`.
- `wishlist_only` groups reject exclusion edits with `400 GROUP_INVALID_SETTINGS`.
- Rules must reference active participants in the same group. Inactive, foreign, unknown, self, duplicate, overlapping, or malformed rule IDs return `400 VALIDATION_ERROR` with field errors and never reveal cross-group membership.
- Strict request bodies and rule arrays over the bounds return `400 VALIDATION_ERROR`; malformed JSON returns `400 INVALID_JSON`; unexpected fields are rejected with `400 VALIDATION_ERROR`.

Persistence is atomic and runs in a single transaction: lock the owned group row with `FOR UPDATE`, check status/type, load active drawers in deterministic order, validate membership, run `checkFeasibility()`, return unchanged with `422` if infeasible (before any write), delete only `source = 'manual'` rows for the group, expand rules to directed rows and chunk-insert with `source = 'manual'`, update `excludeMode`/`updatedAt`, and return canonical reconstructed rules sorted deterministically by giver/excluded/direction. Reciprocal one-way rows return as one `mutual` rule. `previous_draw` rows are preserved by the replacement workflow. Feasibility never calls assignment generation or reads/writes `assignments`.

Responses include `Cache-Control: private, no-store`:

- `200 { feasible: true, rules }` with canonical rules.
- `422 { feasible: false, reason, code?, bottleneck? }` for infeasible rules; existing rules and group mode remain unchanged.
- Error statuses per the table below (`400`, `401`, `403`, `404`, `409`, `500`).

**M3 verification boundary:** Handler tests use an in-memory exclusion store and fake rate-limit store; store/compatibility tests use fake Drizzle transaction/query builders. They verify transaction entry, `FOR UPDATE` request, statement order, rule expansion/chunking, canonical responses, compatibility cleanup statements, failure propagation, and assignment-solver isolation. They do **not** prove live PostgreSQL rollback after partial writes, actual row-lock blocking/concurrency, migration/schema enforcement, or rate-limit behavior under a real database.

## Draw a group

`POST /api/groups/{groupId}/draw` — **Existing (M5)**

Requires the authenticated `ss_session` cookie and same-origin/CSRF protection. The group ID must be a UUID; unknown or other-organiser groups return `404 GROUP_NOT_FOUND`. The request body is a strict JSON object with a 1 KiB streaming cap and **no fields** (`{}`); malformed JSON returns `400 INVALID_JSON`, and unknown fields (including `notifyParticipants`) or non-object payloads return `400 VALIDATION_ERROR`. Every response includes `Cache-Control: private, no-store`.

Lifecycle and validation:

- Only owned `draw` groups in `draft` or `open` status can be drawn. `wishlist_only` groups return `400 GROUP_INVALID_SETTINGS`; an already `drawn` group returns `409 GROUP_ALREADY_DRAWN` (use redraw with explicit confirmation); `archived` groups return `409 GROUP_NOT_EDITABLE`.
- Active drawers are the group participants with `participatesInDraw = true`, loaded deterministically by `createdAt` then `id`. All persisted exclusion rows for the group are read as directed `one_way` input (reciprocal mutual rows persist as two directed rows). Existing `previous_draw` rows are preserved and treated the same way for the draw input. Exclusions referencing inactive participants are ignored for matching.
- The pure `checkFeasibility()` helper runs on the active drawer set and directed exclusions **before** `generateAssignments()` or any write. If infeasible (for example fewer than 3 active drawers or an impossible exclusion graph), the endpoint returns the direct `422 { feasible: false, reason, code?, bottleneck? }` body with no assignment generation and no persistence changes.

Persistence is atomic in one Drizzle transaction:

- Lock the owned group row with `FOR UPDATE` before reading the roster or exclusions or writing anything.
- Validate lifecycle/type, load active drawers and persisted exclusions, run pure `checkFeasibility()`, then run `generateAssignments()` and defensively assert a complete bijection over the active set.
- Insert current-round assignment rows with `draw_round = 1`, then update `groups` with `status = 'drawn'`, `drawnAt`, `drawRound = 1`, and `updatedAt` in the same transaction.
- No emails or participant notifications are sent. `GroupRecord` and the existing group/list/detail projections are unchanged (no `drawRound` field is added to them).

Success: `200` with exactly:

```json
{ "status": "drawn", "drawnAt": "2026-12-23T12:00:00.000Z", "count": 4 }
```

The response never includes assignment rows, assignment IDs, giver/receiver pairs, derived mappings, or participant IDs. Errors are `400 INVALID_GROUP_ID`/`INVALID_JSON`/`VALIDATION_ERROR`, `401 UNAUTHENTICATED`, `403 FORBIDDEN_ORIGIN`, `404 GROUP_NOT_FOUND`, `409 GROUP_ALREADY_DRAWN`/`GROUP_NOT_EDITABLE`, direct `422` feasibility body, and generic `500 INTERNAL_ERROR` without database, matching-engine, or assignment details.

## Redraw a group

`POST /api/groups/{groupId}/redraw` — **Existing (M5)**

Requires the authenticated `ss_session` cookie and same-origin/CSRF protection. The group ID must be a UUID; unknown or other-organiser groups return `404 GROUP_NOT_FOUND`. The body must be the strict JSON object `{ "confirmReset": true }` with a 1 KiB streaming cap; missing/false/non-boolean `confirmReset` and unknown fields (including `notifyParticipants`) return `400 VALIDATION_ERROR`, and malformed JSON returns `400 INVALID_JSON`. Every response includes `Cache-Control: private, no-store`.

Lifecycle and validation:

- Only owned `drawn` `draw` groups can be redrawn. `wishlist_only` groups return `400 GROUP_INVALID_SETTINGS`; `draft` or `open` groups return `409 GROUP_NOT_DRAWN`; `archived` groups return `409 GROUP_NOT_EDITABLE`.
- Active drawers and persisted exclusions are loaded under the same owned-group-row `FOR UPDATE` lock as draw, with all persisted exclusion rows treated as directed `one_way` input and existing `previous_draw` rows preserved.
- Pure `checkFeasibility()` runs before `generateAssignments()` or any write. If infeasible, the endpoint returns the direct `422 { feasible: false, reason, code?, bottleneck? }` body and leaves the old assignments, group reveal metadata, and participant reveal state untouched.

Persistence is atomic in one Drizzle transaction:

- Lock the owned group row with `FOR UPDATE`, validate lifecycle/type, load active drawers and persisted exclusions, run pure `checkFeasibility()`, then run `generateAssignments()` and defensively assert a complete bijection.
- Delete all existing assignment rows for the group, insert the new assignment rows with `draw_round = group.draw_round + 1`, update `groups` (`status = 'drawn'`, refreshed `drawnAt`/`updatedAt`, incremented `drawRound`), and clear `participants.revealedAt` to `null` for the group. `participants.inviteStatus` is unchanged.
- No emails or participant notifications are sent.

Success: `200` with exactly:

```json
{ "status": "drawn", "drawRound": 2 }
```

The response never includes assignment rows, assignment IDs, giver/receiver pairs, derived mappings, or participant IDs. Errors are `400 INVALID_GROUP_ID`/`INVALID_JSON`/`VALIDATION_ERROR`/`GROUP_INVALID_SETTINGS`, `401 UNAUTHENTICATED`, `403 FORBIDDEN_ORIGIN`, `404 GROUP_NOT_FOUND`, `409 GROUP_NOT_DRAWN`/`GROUP_NOT_EDITABLE`, direct `422` feasibility body, and generic `500 INTERNAL_ERROR` without database, matching-engine, or assignment details.

**Schema and M5 verification boundary:** The additive migration `drizzle/0003_add_group_draw_round.sql` adds `groups.draw_round` as `INTEGER NOT NULL DEFAULT 1` with `CHECK (draw_round >= 1)` named `groups_draw_round_positive`; `assignments` remains current-round-only. Handler tests use an in-memory draw store; store tests use fake Drizzle transaction/query stubs and a mocked assignment generator to verify locking order, feasibility-before-generation/write behavior, directed `one_way` exclusion mapping, atomic statement order, reveal reset, privacy, and error propagation only. They do **not** prove applied migration behavior, live PostgreSQL rollback after partial writes, real `FOR UPDATE` contention/concurrency, or browser E2E behavior.

## Archive group

`POST /api/groups/{groupId}/archive` — **Existing**

Archives an owned group without deleting group, participant, assignment, or other historical rows. Repeated archive requests succeed idempotently and return `{ status: "archived", alreadyArchived: true }` after the first transition.

There is deliberately no `DELETE /api/groups/{groupId}` route. Existing architecture rules prioritize historical integrity and explicitly provide archival; they do not authorize permanent deletion.

## Participant management

All participant endpoints are organiser-only and group-scoped. Unknown groups and groups owned by another organiser both return `404 GROUP_NOT_FOUND`. For editable (`draft`/`open`) groups, a participant ID from another group is treated as missing with `404 PARTICIPANT_NOT_FOUND`; for drawn/archived groups, the lifecycle `409 GROUP_NOT_EDITABLE` check can take precedence before participant lookup. Mutating requests enforce same-origin/CSRF protection.

### Lifecycle rules

- Roster create/update/delete are allowed only while the group status is `draft` or `open`. Drawn and archived groups are read-only for roster changes and return `409 GROUP_NOT_EDITABLE`; explicit redraw confirmation can replace assignments for a drawn group, but roster changes remain blocked while it is drawn.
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
- Creation, rotation, and email delivery generate a new token using `src/lib/auth/tokens.ts` and build a fragment URL `<appOrigin>/i#<token>` so raw tokens never appear in server request paths or access logs. Client code reads the fragment, strips it immediately, and submits the token only in `POST` JSON bodies. `NEXT_PUBLIC_APP_URL` is validated as an `http`/`https` origin with no credentials, path, query, or fragment. Token hashes are never returned.
- Rotation replaces the stored hash through a single transaction-backed update, immediately invalidating the previous invitation URL while leaving other participants unaffected.
- Optional email delivery (`POST /api/groups/{groupId}/participants/{participantId}/send-invite`) uses the rotate-then-send flow documented below.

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

When a participant update changes `participatesInDraw` from `true` to `false`, the same transaction deletes exclusion rows in that group where the participant is either `giver_id` or `excluded_receiver_id` (both manual and historical sources) before returning the unchanged safe projection. Other profile updates, deletes, organiser protections, and token rotation behavior are unchanged.

### Remove participant

`DELETE /api/groups/{groupId}/participants/{participantId}` — **Existing**

Returns `204` with an empty body and `Cache-Control: private, no-store`. Only allowed for `draft` or `open` groups. The organiser participant returns `409 PARTICIPANT_ORGANISER_PROTECTED`. As a defensive integrity guard, a participant referenced by any assignment returns `409 PARTICIPANT_HAS_ASSIGNMENTS` and is not removed. Existing database foreign keys cascade cleanup of exclusion rows that reference the removed participant. Missing/foreign participants return `404 PARTICIPANT_NOT_FOUND`; drawn/archived groups return `409 GROUP_NOT_EDITABLE`.

### Rotate invitation token

`POST /api/groups/{groupId}/participants/{participantId}/rotate-token` — **Existing**

Auth and CSRF protected; request body is unused (clients may send `{}`). Generates a new token, replaces the stored hash through a transaction-backed update, and returns `200 { inviteUrl }` — no other fields. Once replaced, the previous invitation URL no longer verifies. Works for draft, open, and drawn groups, including the organiser participant; archived groups return `409 GROUP_NOT_EDITABLE`; missing/foreign participants return `404 PARTICIPANT_NOT_FOUND`.

### Send invitation email (optional, M6)

`POST /api/groups/{groupId}/participants/{participantId}/send-invite` — **Existing (M6)**

Requires the authenticated `ss_session` cookie, same-origin/CSRF protection, and a strict empty JSON body (`{}`, 1 KiB cap). Rate-limited per user (`30` requests per 15-minute window).

- **Rotate-then-send**: Locks the owned group row (`draft`, `open`, or `drawn`; `archived` returns `409 GROUP_NOT_EDITABLE`), verifies the participant belongs to the group and has an email (`409 PARTICIPANT_NO_EMAIL` if missing), commits a fresh `invite_token_hash` (immediately invalidating any previous link), and sends `/i#<token>` via `MailProvider`.
- **Safety restrictions**: `ConsoleMailProvider` is forbidden when `NODE_ENV === "production"`. Never returns or logs raw tokens, invite URLs, email bodies, or recipient email addresses. Persists metadata-only audit rows in `invite_deliveries` (`drizzle/0004_add_invite_deliveries.sql`, generated not applied): `status` (`sent` | `failed`), `provider`, `provider_message_id`, `error_code`. On mail failure, returns `503 INVITE_DELIVERY_FAILED` with `{ linkReplaced: true }` and never auto-retries.

## Participant invitation resolution & acceptance (M6)

### Resolve invitation

`POST /api/invitation/resolve` — **Existing (M6)**

Public, same-origin/CSRF protected, rate-limited (`60` requests / 60s keyed by token HMAC hash), 2 KiB body cap, `Cache-Control: private, no-store`. Accepts `{ token }` extracted from `/i#<token>`. Returns `200 { group, participant: { name, inviteStatus }, canAccept }` or `404 INVITATION_NOT_FOUND`. Never reveals secret assignments or participant emails.

### Accept invitation

`POST /api/invitation/accept` — **Existing (M6)**

Public (no account required), same-origin/CSRF protected, rate-limited (`30` requests / 15m keyed by token HMAC hash), 2 KiB body cap, `Cache-Control: private, no-store`. Accepts `{ token }` and optionally reads `ss_session`.

- Idempotent: locks the participant row, transitions `pending` → `joined`, and preserves `joined` or `opened_reveal`.
- If the caller happens to have a valid `ss_session` whose normalized email matches the stored participant email and `userId` is `null`, links `userId` automatically.
- Never reveals secret assignments and never modifies `revealedAt`.

### Verification boundary

M2 unit tests exercise the HTTP handlers and service with a fake participant store, plus a fake transaction wrapper whose first read throws. They verify handler/validation contracts, token hashing, and transaction-wrapper entry/failure propagation only. Live PostgreSQL queries, rollback after a mid-transaction write or constraint failure, group-row `FOR UPDATE` locking under concurrent mutations, and schema constraints remain unverified until migrations are applied and integration tests are run.

## Error statuses

| Status | Meaning |
|---|---|
| `400` | Invalid JSON/UUID, malformed pagination, immutable field, invalid type/settings combination (`GROUP_INVALID_SETTINGS`), invalid/duplicate/inactive exclusion rule, `none` with non-empty rules, duplicate participant name, participant cap reached, or Zod validation failure including draw/redraw strict body checks |
| `401` | Missing/invalid session |
| `403` | Cross-origin mutation rejected |
| `404` | Group/participant missing, or group/participant not owned by the authenticated organiser (generic codes: `GROUP_NOT_FOUND`, `PARTICIPANT_NOT_FOUND`) |
| `409` | Group lifecycle state disallows the operation, or a protected/assigned participant cannot be removed (`GROUP_NOT_EDITABLE`, `GROUP_ALREADY_DRAWN`, `GROUP_NOT_DRAWN`, `PARTICIPANT_ORGANISER_PROTECTED`, `PARTICIPANT_HAS_ASSIGNMENTS`) |
| `422` | Exclusion/draw combination is infeasible; body is `{ feasible: false, reason, code?, bottleneck? }` and no persistence changes or token generation occur; for draw/redraw, `generateAssignments()` is not called and old assignments/reveal state remain untouched on failure |
| `429` | Public exclusion-validation rate limit exceeded (`RATE_LIMITED`, with `Retry-After`) |
| `500` | Generic internal failure; database details, emails, token material, assignment data, and assignment mappings are not exposed |

## Not included in this API phase

Open-join links (`/api/join`), private assignment reveal (`/api/invite/:token/reveal`), wish lists, and gift reservations remain **proposed/deferred** in `docs/architecture.md` and are not implemented. Generated schema migrations (`drizzle/0000`–`0004`, including `0003_add_group_draw_round.sql` and `0004_add_invite_deliveries.sql`) have **not** been applied; live PostgreSQL integration, real email delivery, and authenticated DB-session E2E scenarios remain pending.
