# Group Management API

All endpoints require the existing `ss_session` cookie. Mutating requests also pass the shared Origin/Referer and Fetch Metadata policy. Errors use `{ error: { code, message, fieldErrors? } }`; internal database details are not returned.

## Create a group

`POST /api/groups`

| Field | Type | Rules |
|---|---|---|
| `title` | string | Required, trimmed, 1–120 chars |
| `type` | `draw` or `wishlist_only` | Optional; defaults to `draw` |
| `occasion` | string | Required, trimmed, 1–80 chars; the existing schema models this as free text |
| `eventDate` | `YYYY-MM-DD` or `null` | Optional; must be a real calendar date |
| `budgetMinor` | integer or `null` | Optional; 0–5,000,000 paise (₹50,000), matching the researched group budget ceiling |
| `currency` | 3-letter currency code | Optional; defaults to `INR`, normalized uppercase |
| `description` | string or `null` | Optional; up to 2,048 chars, stored in the existing `groups.message` column |
| `excludeMode` | `none` or `manual` | Optional; defaults to `none`; `wishlist_only` groups must use `none` |

`organiserUserId`, group `status`, participants, assignments, and database IDs are not accepted from the request. Organiser identity comes only from the verified session. Creation transactionally inserts one `open` group and returns `201` with `{ group, participantCount: 0 }`.

The current schema stores one optional `budgetMinor`, not minimum and maximum budget values. Event type is represented by free-text `occasion`; no canonical event catalog is defined in the application schema. Participant and exclusion creation is intentionally not part of this phase, so creation is metadata-only.

## List groups

`GET /api/groups?page=1&limit=20`

Only groups owned by the authenticated organiser are returned. `page` defaults to 1; `limit` defaults to 20 and must be 1–100. Groups are ordered newest first, with ID as a deterministic tie-breaker. Each group includes `participantCount`.

Response shape: `{ groups: [], pagination: { page, limit, total, totalPages } }`.

## Get group details

`GET /api/groups/{groupId}`

The group ID must be a UUID. Only the organiser can access the detail response. Unknown and other-organiser groups both return `404 GROUP_NOT_FOUND`. The participant projection contains ID, display name, draw-participation flag, organiser flag, invite status, and creation time; it excludes participant email addresses and invite token hashes. Secret assignment rows are never queried or serialized.

## Update group

`PATCH /api/groups/{groupId}`

Accepts a non-empty subset of the mutable metadata: `title`, `occasion`, `eventDate`, `budgetMinor`, `currency`, `description`, and `excludeMode`. `id`, `organiserUserId`, `type`, `status`, draw timestamps, and participant fields are immutable here. Only `draft` and `open` groups are editable. A drawn or archived group returns `409 GROUP_NOT_EDITABLE`; an inaccessible group returns `404`.

## Archive group

`POST /api/groups/{groupId}/archive`

Archives an owned group without deleting group, participant, assignment, or other historical rows. Repeated archive requests succeed idempotently and return `{ status: "archived", alreadyArchived: true }` after the first transition.

There is deliberately no `DELETE /api/groups/{groupId}` route. Existing architecture rules prioritize historical integrity and explicitly provide archival; they do not authorize permanent deletion.

## Error statuses

| Status | Meaning |
|---|---|
| `400` | Invalid JSON, UUID, pagination, immutable field, invalid type/settings combination, or Zod input |
| `401` | Missing/invalid session |
| `403` | Cross-origin mutation rejected |
| `404` | Group missing or not owned by the authenticated organiser |
| `409` | Group lifecycle state disallows update |
| `500` | Generic internal failure; database details are not exposed |

## Not included in this API phase

Participant CRUD, exclusion rule CRUD/feasibility checks, join links, invitations, draw/redraw, reveals, wish lists, and frontend work remain out of scope. The generated schema migration was not applied; runtime database integration and end-to-end testing remain pending until configured infrastructure is available.
