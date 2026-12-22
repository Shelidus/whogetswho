# Group Management API

**Status (Phase 5C M1):** The five metadata-only routes in this document are implemented. Participant, exclusion, draw, invite/join, reveal, and wishlist routes described in `docs/architecture.md` are **proposed** for later Phase 5C/5D milestones and are not implemented. M1 added no API routes, database schema changes, migrations, auth changes, or matching-engine changes.

All implemented endpoints require the existing `ss_session` cookie. Mutating requests also pass the shared Origin/Referer and Fetch Metadata policy. Errors use `{ error: { code, message, fieldErrors? } }`; internal database details are not returned.

## Canonical shared contracts

These rules live in `src/lib/validation/schemas.ts` and are shared with the creation wizard:

| Field | Canonical rule |
|---|---|
| `title` | Required, trimmed, 1–64 characters |
| Participant/organiser name | Required, trimmed, 1–32 characters; duplicate participant names are rejected case-insensitively after trimming |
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

The current schema stores one optional `budgetMinor`, not minimum and maximum budget values. `occasion` is stored as the preset-name string; there is no separate event-type table or slug column. Participant and exclusion creation is intentionally not part of this phase, so creation is metadata-only.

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

## Error statuses

| Status | Meaning |
|---|---|
| `400` | Invalid JSON, UUID, pagination, immutable field, invalid type/settings combination, duplicate participant name, or Zod input |
| `401` | Missing/invalid session |
| `403` | Cross-origin mutation rejected |
| `404` | Group missing or not owned by the authenticated organiser |
| `409` | Group lifecycle state disallows update |
| `500` | Generic internal failure; database details are not exposed |

## Not included in this API phase

Participant CRUD, exclusion rule CRUD/feasibility checks, join links, invitations, draw/redraw, reveals, and wish lists remain **proposed** contracts in `docs/architecture.md` and are not implemented. The generated schema migration was not applied; runtime database integration and end-to-end testing remain pending until configured infrastructure is available.
