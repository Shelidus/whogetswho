# Secret Santa Platform — Clean-Room Architecture & Tech Selection

> **Status**: Phase 4 **APPROVED** (2026-12-19) — proceeding to Phase 4.5 bootstrap.
> Approved decisions: Next.js App Router + TS + Tailwind + shadcn/ui + Zod + Drizzle ORM + PostgreSQL (Neon) + Vercel; 6-digit OTP (10-min TTL); strict organiser privacy (never sees secret assignments); mutual exclusions default with optional one-way toggle; Mailpit/console adapter locally + Resend interface for production; separated feasibility check & assignment generation with honest randomness guarantees.
> **Phase 5C M1 contract reconciliation (2026-12-21)**: Canonical validation, exclusion-mapping, OTP, and capability-token contracts documented in this file and `docs/api-groups.md`; existing versus proposed endpoints are explicitly marked. No schema, migration, route, auth implementation, or matching-engine changes were made in M1.
> **Phase 5C M2 participant & invitation-token APIs (2026-12-22)**: Organiser-scoped participant list/create/update/delete and invite-token rotation endpoints are implemented (`/api/groups/:groupId/participants*`). Roster mutations are limited to `draft`/`open`; token rotation is limited to non-archived groups; projections expose `hasEmail` and never emails/token hashes/assignments; raw tokens appear only inside `inviteUrl` built from a validated HTTP(S) origin; organiser participant names normalize deterministically with NFC and locale-independent lowercasing, and participant UUID path values are compared case-insensitively. No schema, migration, email-delivery, auth/OTP, matching-engine, or M3+ changes were made. M2 unit tests use handler/store fakes and a fake transaction wrapper; live PostgreSQL transaction/rollback, locking/concurrency, and schema-constraint behavior remain unverified.
> **Phase 5C M3 exclusions & feasibility APIs (2026-12-22)**: Public `POST /api/groups/validate-exclusions` and organiser `PUT /api/groups/:groupId/exclusions` are implemented with validation hardening (`none` requires empty rules, strict bodies, 5,000-rule/1 MiB limits), pure `checkFeasibility()` checks, and atomic transaction-backed exclusion replacement under a group-row `FOR UPDATE` lock (manual rows deleted/replaced, `source = 'manual'`, canonical returned rules). Group `PATCH` switching `excludeMode` to `none` clears manual rows atomically; participant `PATCH` opting out (`true` → `false`) deletes exclusion rows as giver/receiver in the same transaction. No schema, migration, matching-engine, auth/OTP, email, or assignment-generation changes were made. M3 unit tests use handler/store fakes and fake transaction wrappers; live PostgreSQL rollback, lock contention, constraints, and rate-limit persistence remain unverified.
> **Phase 5C M4 atomic wizard completion (2026-12-22)**: Added authenticated, same-origin `POST /api/groups/complete`, which validates required metadata, a strict 3–500 participant roster with exactly one organiser and local `clientId`s, and canonical exclusions; runs pure `checkFeasibility()` before token generation or writes (direct `422` if infeasible); derives organiser identity/email from the session; generates server participant UUIDs and HMAC-hashed invite tokens; and persists the group (`open`), organiser, other participants, and chunked `source = 'manual'` exclusions in one Drizzle transaction. The `201` response exposes safe projections plus one-time `inviteUrl` values (raw tokens are never hashed back, logged, or stored in browser storage) and no emails/assignments/organiser user ID. The wizard calls this endpoint after OTP verification, holds completion in React memory, clears the sessionStorage draft, stops autosave, and guards navigation/resubmission. Existing metadata-only `POST /api/groups`, auth/OTP/session code, matching engine, and schema/migrations are unchanged. M4 tests use handler/service/store fakes and fake transaction stubs; live PostgreSQL rollback/uniqueness and browser E2E remain unverified, and request-level idempotency is deferred (ambiguous failures are not auto-retried).
> **Phase 5C M5 draw and redraw (2026-12-23)**: Added authenticated, same-origin `POST /api/groups/:groupId/draw` and `POST /api/groups/:groupId/redraw`, backed by `src/lib/groups/draw-*` and thin App Router routes. Draw accepts strict `{}` for owned `draft`/`open` `draw` groups; redraw accepts strict `{ confirmReset: true }` for owned `drawn` `draw` groups and rejects unknown fields including `notifyParticipants`. Both run pure `checkFeasibility()` before `generateAssignments()` or any write inside one transaction that locks the owned group row `FOR UPDATE`; redraw deletes all existing group assignment rows before inserting the next round, increments `groups.draw_round`, refreshes `drawnAt`/`updatedAt`, and clears group participants' `revealedAt` while leaving `inviteStatus` unchanged. Added additive migration `drizzle/0003_add_group_draw_round.sql` (`groups.draw_round INTEGER NOT NULL DEFAULT 1`, `CHECK (draw_round >= 1)`). Responses expose only `{ status: "drawn", drawnAt, count }` or `{ status: "drawn", drawRound }` and never assignments, mappings, or participant pairs; `GroupRecord` and existing group/list/detail projections are unchanged. No emails/notifications were added, `src/lib/matching/**` is unchanged, and tests use handler/store fakes and fake transaction stubs; live PostgreSQL migration application, row-lock concurrency, rollback, and browser E2E remain unverified.
> **Phase 5C M6 sign-in, dashboard, group console, invitation acceptance & optional invite delivery (2026-12-23)**: Added `/sign-in`, `/dashboard`, `/groups/[id]`, and `/i` pages; `GET /api/groups/:groupId/exclusions` (owner-scoped, `source = 'manual'` only); `POST /api/invitation/{resolve,accept}` using `/i#<token>` URL fragments submitted only in POST JSON bodies (no account required, idempotent acceptance, never reveals assignments or modifies `revealedAt`); optional rotate-then-send `POST /api/groups/:groupId/participants/:participantId/send-invite` backed by metadata-only `invite_deliveries` (`drizzle/0004_add_invite_deliveries.sql`, generated but **not** applied); and low-risk auth/mail policy hardening (forbidding `console` mail in production, fixed 30-day sessions, safe `getSafeNextPath` redirects, malformed-cookie handling, `private, no-store` headers; OTP behavior unchanged). Open join (`/j`, `/api/join`) and Phase 5D (reveal, wish lists, gift reservations) remain deferred. Unit tests pass (`357/357` across 33 files using fakes/stubs), `typecheck`/`lint`/`build` pass, and Playwright (`tests/e2e/m6-flows.spec.ts` + `health.spec.ts`) passes `10 passed, 2 skipped, 0 failed` (`PLAYWRIGHT_BASE_URL=http://localhost:3000`); the 2 skipped E2E tests are authenticated `/dashboard` and `/groups/[id]` flows requiring a real session backed by a migrated PostgreSQL database. Live PostgreSQL verification remains pending.
> **Attribution rule**: Throughout this document, every requirement is tagged as:
> - **[DN-VERIFIED]**: directly observed behavior in Drawnames India (`research/01–06`).
> - **[DN-INFERRED]**: deduced pattern from Drawnames metadata/structure.
> - **[DECISION]**: our independent clean-room engineering choice (zero proprietary code, assets, or branding).

---

## 1. Recommended Technology Stack (Zero-Cost / Open-Source First)

| Layer | Choice | License / Free Tier | Justification |
|---|---|---|---|
| **Framework & API** | **Next.js (App Router, TypeScript)** | MIT / Vercel Hobby (free) | Unified SSR + REST Route Handlers + React UI in one repo. Zero CORS setup, built-in SEO (matches **[DN-VERIFIED]** SSR pattern), strict server/client secret boundary. |
| **Styling & UI** | **Tailwind CSS** + **shadcn/ui (Radix primitives)** + **Lucide icons** | MIT / Free | Mobile-first responsive layouts, accessible dialogs/dropdowns/steppers, tiny CSS footprint, original clean visual design. |
| **Validation** | **Zod** | MIT / Free | Shared client + server schemas (eliminates drift between wizard validation and API validation). |
| **Database** | **PostgreSQL** (Neon Serverless Free Tier) | Open-source DB / Neon free tier (0.5 GB, branching, no card) | Strong relational constraints (`UNIQUE`, `CHECK`, FK cascades) protect draw integrity and prevent self-draws or duplicate assignments. |
| **ORM & Migrations** | **Drizzle ORM** + `drizzle-kit` | Apache 2.0 / Free | Tiny runtime footprint, SQL-transparent, serverless-friendly, end-to-end TypeScript types without Prisma engine overhead. |
| **Auth & Sessions** | **Custom passwordless email OTP + DB-backed HTTP-only sessions** (`crypto`, HMAC-SHA256) | Built-in Node Web Crypto / Zero cost | Avoids vendor auth limits, mirrors **[DN-VERIFIED]** passwordless-first UX, supports zero-account invite links for participants. |
| **Email Delivery** | **`MailProvider` interface**: **Resend** (prod) / **Mailpit** or console (dev) | Resend free tier (100/day, 3,000/mo); Mailpit MIT | Clean HTTP API (no fragile SMTP); abstracting allows zero-cost swap to Brevo/SMTP later. Copyable/WhatsApp links work with zero email cost. |
| **Rate Limiting** | **PostgreSQL-backed sliding-window table** (optional Upstash Redis later) | Zero extra infra | Keeps MVP footprint to 1 web host + 1 DB while safely throttling OTP creation, verification, and invite token attempts. |
| **Testing** | **Vitest** (unit/algorithm) + **Playwright** (E2E mobile/desktop) | MIT / Apache 2.0 | Essential for proving matching algorithm invariants and end-to-end wizard + reveal flows. |
| **Hosting & CI** | **Vercel (Hobby)** + **Neon Postgres** + **GitHub Actions** | Free tiers | Push-to-deploy previews, automatic HTTPS, zero server ops, free CI test/lint gates. |

**Alternatives considered & rejected for MVP**:
- *Separate React SPA + Express/FastAPI*: doubles deployments, CORS config, and env management with no MVP benefit.
- *NoSQL (MongoDB/Firestore)*: weaker guarantees for bipartite exclusion integrity, unique draw pairs, and atomic redraw transactions.
- *Managed Auth (Clerk/Auth0)*: unnecessary third-party dependency and MAU caps; still wouldn't solve participant token-link access.
- *Client-side external API keys* (observed in **[DN-VERIFIED]** Gift Finder): rejected; all future external integrations are server-proxied.

> **Decision summary**: Drawnames uses Vue 3 ESM islands on an **[DN-INFERRED]** ASP.NET monolith with Azure Functions. Our **[DECISION]** uses a single Next.js + PostgreSQL modular monolith for simplicity, type safety, and free-tier sustainability.

---

## 2. System Architecture Diagram

```mermaid
flowchart TD
    subgraph Client["Browser / Mobile Client (Responsive UI)"]
        Wizard["Setup Wizard (sessionStorage draft)"]
        Dash["Organiser Dashboard"]
        Reveal["Private Reveal & Wish List UI"]
    end

    subgraph App["Next.js Modular Monolith (Vercel Free Tier)"]
        Pages["App Router SSR Pages & Layouts"]
        API["Route Handlers (/api/*) + Zod Validation"]
        Auth["Auth & Token Guard (Session + Invite Token)"]
        Matcher["Matching Engine (Bipartite Feasibility + Draw)"]
        Mail["MailProvider Adapter"]
    end

    subgraph Data["Persistence & External (Free Tiers)"]
        PG[("PostgreSQL (Neon Serverless)")]
        Resend["Resend API / Dev Mailpit"]
    end

    Wizard --> Pages
    Wizard --> API
    Dash --> Pages
    Dash --> API
    Reveal --> Pages
    Reveal --> API

    Pages --> Auth
    API --> Auth
    API --> Matcher
    API --> Mail

    Auth --> PG
    API --> PG
    Matcher --> PG
    Mail --> Resend
```

---

## 3. Database Schema & Relationships (PostgreSQL via Drizzle)

**[DECISION]** Clean-room relational schema inspired by **[DN-VERIFIED]** entities (`lottery`, `members`, `excludes`, budget in minor units, `wishlist`) and hardened with strict DB-level constraints.

```mermaid
erDiagram
    USERS ||--o{ SESSIONS : owns
    USERS ||--o{ GROUPS : organises
    USERS ||--o{ PARTICIPANTS : "optionally links"
    GROUPS ||--o{ PARTICIPANTS : contains
    GROUPS ||--o{ EXCLUSIONS : enforces
    GROUPS ||--o{ ASSIGNMENTS : produces
    GROUPS ||--o{ WISHLISTS : scopes
    PARTICIPANTS ||--o{ EXCLUSIONS : "giver excludes"
    PARTICIPANTS ||--o{ EXCLUSIONS : "receiver excluded"
    PARTICIPANTS ||--o| ASSIGNMENTS : "draws as giver"
    PARTICIPANTS ||--o| ASSIGNMENTS : "drawn as receiver"
    PARTICIPANTS ||--o| WISHLISTS : owns
    WISHLISTS ||--o{ WISHLIST_ITEMS : lists
    WISHLIST_ITEMS ||--o| GIFT_RESERVATIONS : "reserved once"
    PARTICIPANTS ||--o{ GIFT_RESERVATIONS : reserves

    USERS {
        uuid id PK
        text email UK
        text display_name
        timestamptz created_at
    }
    SESSIONS {
        uuid id PK
        uuid user_id FK
        text token_hash UK
        timestamptz expires_at
        timestamptz created_at
    }
    OTP_CHALLENGES {
        uuid id PK
        text email
        text code_hash
        text purpose
        int attempts
        timestamptz expires_at
        timestamptz consumed_at
        timestamptz created_at
    }
    GROUPS {
        uuid id PK
        uuid organiser_user_id FK
        text type "draw | wishlist_only"
        text status "draft | open | drawn | archived"
        text title
        text occasion
        date event_date
        int budget_minor "paise / minor units"
        text currency "INR default"
        text message "max 2048 chars"
        text exclude_mode "none | manual | previous_draw"
        text open_join_token_hash UK
        uuid parent_group_id FK "nullable, reuse flow"
        timestamptz drawn_at
        int draw_round "not null, default 1, >= 1"
        timestamptz created_at
        timestamptz updated_at
    }
    PARTICIPANTS {
        uuid id PK
        uuid group_id FK
        uuid user_id FK "nullable"
        text name
        text email "nullable"
        bool participates_in_draw
        bool is_organiser
        text invite_token_hash UK
        text invite_status "pending | joined | opened_reveal"
        timestamptz revealed_at
        timestamptz created_at
    }
    EXCLUSIONS {
        uuid id PK
        uuid group_id FK
        uuid giver_id FK
        uuid excluded_receiver_id FK
        text source "manual | previous_draw"
    }
    ASSIGNMENTS {
        uuid id PK
        uuid group_id FK
        uuid giver_id FK
        uuid receiver_id FK
        int draw_round
        timestamptz created_at
    }
    WISHLISTS {
        uuid id PK
        uuid group_id FK "nullable for standalone"
        uuid participant_id FK "nullable for standalone"
        uuid user_id FK "nullable"
        text title
        timestamptz updated_at
    }
    WISHLIST_ITEMS {
        uuid id PK
        uuid wishlist_id FK
        text title
        text url "nullable, http/https only"
        int price_minor "nullable"
        text notes "nullable"
        int sort_order
        timestamptz created_at
    }
    GIFT_RESERVATIONS {
        uuid id PK
        uuid item_id FK UK
        uuid reserved_by_participant_id FK
        timestamptz created_at
    }
    RATE_LIMITS {
        text key PK
        int count
        timestamptz window_reset_at
    }
```

### Critical Database Constraints
- **`EXCLUSIONS`**: `CHECK (giver_id <> excluded_receiver_id)`, `UNIQUE (group_id, giver_id, excluded_receiver_id)`.
- **`GROUPS`**: `draw_round` is `INTEGER NOT NULL DEFAULT 1` with `CHECK (draw_round >= 1)` named `groups_draw_round_positive` (additive migration `drizzle/0003_add_group_draw_round.sql`). It counts draw rounds independently of current-round-only assignment rows.
- **`INVITE_DELIVERIES`** (additive migration `drizzle/0004_add_invite_deliveries.sql`, generated and not yet applied): metadata-only audit table (`id`, `group_id`, `participant_id` with composite same-group FK, `status` `sent | failed`, `provider`, `provider_message_id`, `error_code`, `created_at`). Never stores raw tokens, invite URLs, email bodies, or recipient email addresses.
- **`ASSIGNMENTS`**:
  - `CHECK (giver_id <> receiver_id)` (mathematically impossible to draw self).
  - `UNIQUE (group_id, giver_id)` and `UNIQUE (group_id, receiver_id)` (strict bijection inside each group).
  - `ON DELETE CASCADE` on `group_id` so redraws replace the entire round atomically inside a single SQL transaction.
- **`GIFT_RESERVATIONS`**: `UNIQUE (item_id)` prevents double-claiming a gift; API **never** returns `reserved_by_participant_id` to the wishlist owner (anonymous reservation!).
- **Minor currency units**: `budget_minor` and `price_minor` stored as integers (INR × 100 paise), matching **[DN-VERIFIED]** convention.
- **Token hygiene**: `invite_token_hash`, `open_join_token_hash`, `session.token_hash`, and `otp_challenges.code_hash` store **only domain-separated HMAC-SHA256 digests** (via `hashCapabilityToken` / `hashOtpCode` with the corresponding server secret) — raw tokens/codes are returned or emailed once and never persisted in plaintext or logged. M2/M4/M6 invite links use the URL fragment `/i#<token>` so raw tokens never appear in server request paths or access logs; client code extracts and strips the fragment immediately and transmits the token only in `POST` JSON bodies. Organiser responses expose at most `hasEmail` rather than email addresses or token hashes.
- **Bounds** (**[DN-VERIFIED]**): app enforces `3 <= participants <= 500`, `message <= 2048` chars, `exclusions` enabled when active `drawMembers >= 4`. Canonical shared validation adds: participant/organiser name `1–32` chars, group/celebration name `1–64` chars, invitation message trimmed `1–2048` chars, group budget `0–5,000,000` paise (₹50,000), 11 researched occasion presets, real `YYYY-MM-DD` event dates, and unique participant names compared case-insensitively after trimming. Wishlist item price uses its separate generous cap (₹5,00,000) and is not a group budget.
- **Exclusion contract and mapping**: API rules are canonical `{ giverId, excludedId, direction }` with `direction: "mutual" | "one_way"` (default `mutual` in request schemas). `participantIds` identifies the active drawing set. Pure helpers in `src/lib/validation/exclusions.ts` expand a mutual rule into two directed persistence rows `(giver_id, excluded_receiver_id)` and a one-way rule into one row; reconstruction collapses reciprocal directed rows back into one canonical mutual rule and leaves unpaired rows as one-way. Duplicate rules (including reversed mutual pairs), overlapping mutual/one-way rules, duplicate directed rows, unknown/missing participant IDs, and self-exclusions are rejected. Exclusions are valid only for `draw` groups with at least 4 active drawing participants; `wishlist_only` groups must stay on `excludeMode: "none"` with no exclusions. Although the database enum retains `previous_draw` for forward compatibility, Phase 5C API/domain schemas reject it as unsupported.

---

## 4. API Endpoint Specification (Clean REST JSON)

**[DECISION]** Clean REST endpoints replacing Drawnames' PascalCase RPC + full-object echo pattern. All mutating routes validate JSON with Zod, enforce Origin/CSRF checks, and return consistent `{ error: { code, message, fieldErrors? } }`.

**Implementation status legend:** **Existing** = implemented and route wired now; **Proposed** = canonical target contract for later Phase 5C/5D milestones and not yet implemented as a route. M1 created no new API routes; M2 participant routes, M3 exclusion/feasibility routes, the M4 atomic completion route, and the M5 draw/redraw routes are marked Existing.

### Auth & Session
| Status | Method | Path | Auth | Request | Response / Errors |
|---|---|---|---|---|---|
| Existing | `POST` | `/api/auth/otp/request` | Public (RL) | `{ email, purpose: "signin" \| "create_group" }` (`purpose` defaults to `signin`) | `200 { status: "sent", cooldownSeconds, expiresInSeconds }` (identical shape whether account exists or not); `409 OTP_COOLDOWN` active cooldown; `429 RATE_LIMITED`; `503 OTP_DELIVERY_FAILED` (undelivered challenge unusable, request quota refunded) |
| Existing | `POST` | `/api/auth/otp/verify` | Public (RL) | `{ email, code, purpose }` (6-digit `code`; `purpose` must match the challenge) | `200 { user }` + sets `HttpOnly; Secure; SameSite=Lax` session cookie; `400 OTP_INVALID` / `OTP_EXPIRED` / `OTP_ALREADY_USED`; `429 OTP_TOO_MANY_ATTEMPTS` (max 5) / `RATE_LIMITED` |
| Existing | `POST` | `/api/auth/logout` | Session | `{}` | `204` (deletes session row + clears cookie) |
| Existing | `GET` | `/api/auth/me` | Optional | — | `200 { user \| null }` |

### Groups & Setup Wizard
| Status | Method | Path | Auth | Request | Response / Notes |
|---|---|---|---|---|---|
| Existing | `POST` | `/api/groups/validate-exclusions` | Public (RL, same-origin) | Strict `{ participantIds[], exclusions: [{ giverId, excludedId, direction? }] }` | `200 { feasible: true }` or `422 { feasible: false, reason, code?, bottleneck? }` (stateless pre-check for wizard; opaque IDs 1–64 chars, unique 3–500 IDs, `exclusions` max 5,000 rules, exclusions require ≥4 active drawers, `direction` defaults to `mutual`; body max 1 MiB; default 60 requests/60s per trusted-proxy client IP; `Cache-Control: private, no-store`; never calls assignment generation; inspired by **[DN-VERIFIED]** `/lottery/checkexcludes` + client timestamp guard) |
| Existing | `POST` | `/api/groups` | Session | `{ type?, title, occasion, eventDate?, budgetMinor?, currency?, description?, excludeMode? }` | `201 { group, participantCount: 0 }` — transactionally creates metadata only; organiser ID comes from session. `title` 1–64 trimmed, `occasion` one of 11 presets, `budgetMinor` 0–5,000,000 paise (₹50,000), `excludeMode` only `"none" \| "manual"` (`previous_draw` rejected), `wishlist_only` requires `"none"`; `eventDate`/`description` remain nullable/optional for backward compatibility but real-date/non-empty validation applies when supplied |
| Existing | `POST` | `/api/groups/complete` | Session (same-origin) | Strict `{ type, title, occasion, eventDate, budgetMinor, currency?, description, excludeMode, exclusionDirection, participants: [{ clientId, name, email?, participatesInDraw, isOrganiser }], exclusions: [{ giverId, excludedId, direction? }] }`; 1 MiB cap; 3–500 named participants; exactly one organiser with no client email; local `clientId` references only; max 5,000 rules | `201 { group, participants: [{ id, clientId, name, participatesInDraw, isOrganiser, inviteStatus, createdAt, inviteUrl }], participantCount }` — organiser ID/email derived from session; pure `checkFeasibility()` before token generation/writes (`422 { feasible: false, reason, code?, bottleneck? }` if infeasible); server participant UUIDs and unique HMAC-hashed invite tokens persisted only as hashes with one-time `inviteUrl`s returned; group (`open`), participants, and expanded `source = 'manual'` exclusions persisted in one transaction; response omits emails/`userId`/`organiserUserId`/token hashes/assignments; no emails sent and no request-level idempotency key (ambiguous failures not auto-retried) |
| Existing | `GET` | `/api/groups?page=1&limit=20` | Session | Pagination query | `200 { groups[], pagination }` — owned groups only, newest first, includes participant counts |
| Existing | `GET` | `/api/groups/:groupId` | Organiser | — | `200 { group, participants[], participantCount }`; inaccessible groups return `404`; participant projection excludes emails/tokens and **never** returns secret assignments |
| Existing | `PATCH` | `/api/groups/:groupId` | Organiser | Partial metadata (`title`, `occasion`, `eventDate`, `budgetMinor`, `currency`, `description`, `excludeMode`) | `200 { group }`; editable only while status is `draft` or `open`; same canonical validation limits and `excludeMode` restrictions as create; `wishlist_only` cannot switch to `manual`; switching `excludeMode` to `none` deletes manual exclusion rows in the same locked transaction, preserving metadata behavior and `previous_draw` rows |
| Existing | `POST` | `/api/groups/:groupId/archive` | Organiser | `{}` | `200 { status: "archived", alreadyArchived }`; idempotent and preserves participants/history |

**Phase 5B/5C M1/M2/M3/M4/M5 API boundary:** `occasion` is stored as the preset-name string (no separate slug/enum column), and shared validation now accepts only the 11 researched preset names. Budget is one optional `budgetMinor` integer capped at ₹50,000; there are no separate minimum/maximum columns. `description` maps to the existing `groups.message` column. The existing metadata-only endpoint keeps `eventDate`/`description` nullable and optional for backward compatibility, while `POST /api/groups/complete` enforces the canonical wizard contract end-to-end with a required real non-null event date, required budget, and a required non-empty trimmed invitation message. Metadata-only creation remains separate and unchanged; participants are managed separately through the M2 roster APIs or atomically through M4 completion. M2 roster create/update/delete is restricted to `draft`/`open` groups, organiser participants are protected from deletion, and token rotation is restricted to owned non-archived groups (`draft`/`open`/`drawn`). Participant projections never expose emails, token hashes, or assignment rows. No `DELETE` endpoint is provided for groups because the approved domain rules do not authorize deleting historical groups. M3 adds the public stateless feasibility endpoint and organiser atomic exclusion replacement (`PUT /api/groups/:groupId/exclusions`), restricted to owned `draft`/`open` draw groups; exclusions are validated against active group participants, stored with `source = 'manual'` only, and feasibility is checked before writes so infeasible requests return `422` without changing existing rows or mode. M3 compatibility rules clear manual exclusions on group `excludeMode: none` and clear participant giver/receiver exclusions on `participatesInDraw: true → false` within the same locked transactions. M4 adds `POST /api/groups/complete`, which validates required metadata, 3–500 named participants with exactly one organiser and local `clientId`s, and canonical exclusions; runs pure `checkFeasibility()` before token generation/writes; maps server participant UUIDs and expanded manual exclusion rows; issues unique invite tokens whose hashes are persisted while raw tokens appear only once in `inviteUrl` values; and inserts group/participants/exclusions in one transaction. Wizard UI calls completion only after OTP verification, stores results in React memory, clears the draft, stops autosave, and blocks further navigation/submission; it never persists invite URLs/tokens. M5 adds locked, atomic organiser draw/redraw execution: both separate pure feasibility validation from assignment generation, run `checkFeasibility()` before `generateAssignments()` or writes, treat all persisted exclusion rows as directed `one_way` input while preserving rows, keep only current-round assignment rows, and never return assignment mappings. Group/list/detail projections and `GroupRecord` remain unchanged (no `drawRound` field added to them). Exclusion and completion APIs never generate, retrieve, or expose assignments; draw/redraw generate assignments only inside their locked transaction and never serialize them.

### Participants & Invitations
| Status | Method | Path | Auth | Request | Response / Notes |
|---|---|---|---|---|---|
| Existing | `POST` | `/api/groups/:groupId/participants` | Organiser | `{ name, email?, participatesInDraw? }` (strict) | `201 { participant, inviteUrl }`; always creates a non-organiser participant with a newly generated HMAC-hashed invite token; allowed only in `draft`/`open`; duplicate names are rejected case-insensitively after trimming; capped at 500 participants per group |
| Existing | `GET` | `/api/groups/:groupId/participants` | Organiser | — | `200 { participants[], participantCount }`; safe organiser projection exposes `hasEmail` (not email) and never token hashes/assignments; read-only listing available in every owned group status |
| Existing | `PATCH` | `/api/groups/:groupId/participants/:pid` | Organiser | Non-empty strict subset of `{ name?, email?, participatesInDraw? }` | `200 { participant }` (same canonical 1–32 name limit and duplicate-name rule); allowed only in `draft`/`open`; can update/opt-out the organiser participant but cannot change `isOrganiser`; profile updates do not rotate tokens; opting out `true → false` deletes giver/receiver exclusion rows for that participant in the same transaction |
| Existing | `DELETE` | `/api/groups/:groupId/participants/:pid` | Organiser | — | `204`; allowed only in `draft`/`open` (drawn requires future redraw flow); organiser participant returns `409 PARTICIPANT_ORGANISER_PROTECTED`; any assignment reference is defensively preserved with `409 PARTICIPANT_HAS_ASSIGNMENTS` |
| Existing | `POST` | `/api/groups/:groupId/participants/:pid/send-invite` | Organiser (RL) | `{}` (1 KiB cap) | `200 { sent: true }` — rotates `invite_token_hash` before sending `/i#<token>` via `MailProvider` (`console` forbidden in production), logs metadata-only `invite_deliveries` row (no tokens/URLs/bodies/emails); `503 INVITE_DELIVERY_FAILED` with `{ linkReplaced: true }` on mail failure |
| Existing | `POST` | `/api/groups/:groupId/participants/:pid/rotate-token` | Organiser | `{}` (body unused) | `200 { inviteUrl }`; replaces `invite_token_hash` via a single transaction-backed update intended to invalidate the previous link immediately (live PostgreSQL atomicity/concurrency unverified); allowed for `draft`/`open`/`drawn`, blocked in `archived`; never returns token hashes |
| Proposed | `GET` | `/api/join/:openToken` | Public | — | `200 { groupSummary, openSlots[] }` (no emails/assignments exposed) |
| Proposed | `POST` | `/api/join/:openToken` | Public (RL) | `{ name, email? }` | `201 { inviteUrl }` (only while `status === "open"`) |

### Exclusions & Draw Execution
| Status | Method | Path | Auth | Request | Response / Notes |
|---|---|---|---|---|---|
| Existing | `GET` | `/api/groups/{groupId}/exclusions` | Organiser | — | `200 { excludeMode, rules[] }` — owner-scoped (`404 GROUP_NOT_FOUND` if missing/foreign); reads `source = 'manual'` rows only; never exposes assignments or emails |
| Existing | `PUT` | `/api/groups/:groupId/exclusions` | Organiser (same-origin) | Strict `{ excludeMode, rules: [{ giverId, excludedId, direction? }] }` | `200 { feasible: true, rules }` or `422 { feasible: false, reason, code?, bottleneck? }`; only owned `draft`/`open` draw groups; `none` requires empty rules; `wishlist_only` returns `400 GROUP_INVALID_SETTINGS`; drawn/archived returns `409 GROUP_NOT_EDITABLE`; rules must reference active same-group participants (uppercase UUIDs normalized lowercase); transaction locks group row `FOR UPDATE`, runs pure `checkFeasibility()` before writes, replaces only `source = 'manual'` rows with chunked inserts, updates mode/timestamp, returns canonical sorted rules; body max 1 MiB and rules max 5,000; `Cache-Control: private, no-store`; never reads/writes assignments |
| Existing | `POST` | `/api/groups/:groupId/draw` | Organiser (same-origin) | Strict `{}`; unknown fields including `notifyParticipants` rejected | `200 { status: "drawn", drawnAt, count }` — owned `draft`/`open` `draw` groups only; `wishlist_only` → `400 GROUP_INVALID_SETTINGS`; already `drawn` → `409 GROUP_ALREADY_DRAWN`; `archived` → `409 GROUP_NOT_EDITABLE`; infeasible active drawer set → direct `422 { feasible: false, reason, code?, bottleneck? }`; one transaction locks the owned group row `FOR UPDATE` before reading roster/exclusions or writing, runs pure `checkFeasibility()` before `generateAssignments()` or writes, inserts current-round assignments (`draw_round = 1`) and updates `groups` (`status = 'drawn'`, `drawnAt`, `drawRound = 1`, `updatedAt`); response **never** includes assignments/mappings; no emails/notifications |
| Existing | `POST` | `/api/groups/:groupId/redraw` | Organiser (same-origin) | Strict `{ confirmReset: true }`; unknown fields including `notifyParticipants` rejected | `200 { status: "drawn", drawRound }` — owned `drawn` `draw` groups only; `wishlist_only` → `400 GROUP_INVALID_SETTINGS`; `draft`/`open` → `409 GROUP_NOT_DRAWN`; `archived` → `409 GROUP_NOT_EDITABLE`; infeasible → direct `422` with old assignments/reveal state untouched; one transaction locks the owned group row `FOR UPDATE`, runs pure `checkFeasibility()` before `generateAssignments()` or writes, deletes all existing group assignment rows, inserts new-round rows with incremented `drawRound`, refreshes `groups.drawnAt`/`updatedAt`, clears `participants.revealedAt` to `null` for the group, and leaves `inviteStatus` unchanged; response **never** includes assignments/mappings; no emails/notifications |

**Canonical exclusion contract:** API rules are `{ giverId, excludedId, direction }` with `direction: "mutual" | "one_way"` (default `mutual`). `participantIds` identifies the active drawing set on the stateless validation endpoint. Pure helpers in `src/lib/validation/exclusions.ts` expand a mutual rule into two directed persistence rows `(giver_id, excluded_receiver_id)` and a one-way rule into one row; reconstruction collapses reciprocal rows back into one canonical mutual rule and leaves unpaired rows as one-way. Duplicate rules (including reversed mutual pairs), overlapping mutual/one-way rules, duplicate directed rows, unknown/missing participant IDs, and self-exclusions are rejected. Exclusions require at least 4 active drawing participants and are forbidden for `wishlist_only` groups; the database enum retains `previous_draw`, but Phase 5C API/domain schemas reject it as unsupported. M3 request schemas are strict and cap rules at 5,000 with a 1 MiB body limit. Persistence uses `checkFeasibility()` only (never `draw.ts` or assignment rows), normalizes group rule UUIDs to lowercase, checks membership against active drawers, and treats infeasible input as a pre-write `422`. The existing `exclusions` table constraints/FKs/indexes and `groups.exclude_mode` are sufficient; no migration was added.

### Invitation Resolution & Acceptance (M6, no account required)
| Status | Method | Path | Auth | Request | Response / Notes |
|---|---|---|---|---|---|
| Existing | `POST` | `/api/invitation/resolve` | Public (RL, same-origin) | `{ token }` (from `/i#<token>` fragment, 2 KiB cap) | `200 { group, participant, canAccept }` — read-only lookup by HMAC token hash; `404 INVITATION_NOT_FOUND` if invalid/replaced; never reveals assignments |
| Existing | `POST` | `/api/invitation/accept` | Public (RL, same-origin; optional session) | `{ token }` (2 KiB cap) | `200 { accepted: true, group, participant }` — idempotent (`pending` → `joined`, preserves `joined`/`opened_reveal`), optionally links `userId` if signed-in email matches; never reveals assignments or modifies `revealedAt` |

### Private Assignment Reveal & Wish Lists (Phase 5D Contracts — 5D.1 Defined)
> Canonical Phase 5D request/response contracts, privacy/authorization matrix, and schema review live in `docs/api-phase5d.md` and `src/lib/validation/schemas.ts`. Per M6 `/i#<token>` token-security decisions, all Phase 5D participant endpoints use `POST` JSON bodies (`{ token, ... }`) under `/api/invitation/*` rather than URL path `:token` segments. Implementation of routes and UI is deferred to Milestones 5D.2–5D.4.

| Status | Method | Path | Auth | Request | Response / Notes |
|---|---|---|---|---|---|
| Existing | `POST` | `/api/invitation/reveal` | Invite Token (`POST` JSON) | `{ token }` | `200 { revealedAt, recipient: { id, name, wishlist } }` — requires accepted invite + drawn group + `participatesInDraw`; idempotent (`revealedAt` preserved); **never** exposes other givers' matches or `reservedByParticipantId` |
| Existing | `POST` | `/api/invitation/wishlist/get` | Invite Token (`POST` JSON) | `{ token }` | `200 { wishlist }` — own wishlist (lazy-created if missing); **strips** all reservation fields (`isReserved`, `reservedByMe`, `reservedByParticipantId`) |
| Existing | `POST` | `/api/invitation/wishlist/update` | Invite Token (`POST` JSON) | `{ token, title }` | `200 { wishlist }` — updates own wishlist title (`409` if archived) |
| Existing | `POST` | `/api/invitation/wishlist/items/add` | Invite Token (`POST` JSON) | `{ token, title, url?, priceMinor?, notes? }` | `201 { wishlist, item }` (`http:`/`https:` URLs only; max 50 items enforced transactionally) |
| Existing | `POST` | `/api/invitation/wishlist/items/update` | Invite Token (`POST` JSON) | `{ token, itemId, ... }` | `200 { wishlist, item }` (owner-only) |
| Existing | `POST` | `/api/invitation/wishlist/items/delete` | Invite Token (`POST` JSON) | `{ token, itemId }` | `200 { wishlist }` (owner-only) |
| Existing | `POST` | `/api/invitation/wishlist/recipient` | Invite Token (`POST` JSON) | `{ token, recipientParticipantId? }` | `200 { wishlist }` (`draw`: assigned recipient only; `wishlist_only`: other group member; exposes `isReserved`/`reservedByMe` only) |
| Existing | `POST` | `/api/invitation/wishlist/peers` | Invite Token (`POST` JSON) | `{ token }` | `200 { peers: [{ id, name }] }` (`wishlist_only` groups only; accepted invite required) |
| Existing | `POST` | `/api/invitation/reservations/create` | Invite Token (`POST` JSON) | `{ token, itemId }` | `201 { itemId, isReserved: true, reservedByMe: true }` (`403` on own wishlist; `409` if already reserved or unrevealed) |
| Existing | `POST` | `/api/invitation/reservations/delete` | Invite Token (`POST` JSON) | `{ token, itemId }` | `200 { itemId, isReserved: false, reservedByMe: false }` (uniform `404` if not reserved by caller) |

*(Optional Phase 2 endpoints are also proposed: `GET /api/groups/:groupId/reuse` for prior-year cloning, `POST /api/gifts/search` server-proxied catalog, `POST /api/helpdesk/question` rate-limited FAQ.)*

---

## 5. Frontend Page & Component Structure

### App Router Pages (Mobile-First Responsive)
| Route | Rendering | Mirrors | Purpose |
|---|---|---|---|
| `/` | SSR / Static | **[DN-VERIFIED]** `/` | Clean landing page with original branding + "Start Secret Santa" / "Share Wish Lists" CTAs |
| `/create` | Client Wizard | **[DN-VERIFIED]** `/secret-santa-generator` | Multi-step setup wizard (`?step=0..8`), `sessionStorage` draft persistence, inline validation |
| `/create/wishlist-group` | Client Wizard | **[DN-VERIFIED]** `/make-wish-lists` | Simplified group creation skipping draw steps |
| `/sign-in` | Client + SSR | **[DN-VERIFIED]** `/account/sign-in` & `/retrieve` | Passwordless 6-digit email OTP sign-in |
| `/dashboard` | SSR (protected) | **[DN-INFERRED]** `/account/my-groups` | Organiser & participant hub listing active/past celebrations |
| `/groups/[id]` | SSR (protected) | **[DN-INFERRED]** organiser console | Tabs: `Overview`, `Participants & Invites`, `Exclusions`, `Draw Controls`, `Settings` |
| `/i/[token]` | SSR (token-gated) | **[DN-INFERRED]** participant view | Private invite home: group summary, reveal card (animated scratch/unbox), recipient wish list, own wish list editor |
| `/j/[openToken]` | SSR (public) | **[DN-VERIFIED]** `Openlink` enum | Self-service join form while group is `open` |
| `/faq` | Static/SSR | **[DN-VERIFIED]** `/faq` | Static accordion FAQ (Phase 2: AI Q&A) |

### Suggested Directory Structure (`src/`)
```text
src/
├── app/
│   ├── (marketing)/page.tsx
│   ├── (marketing)/faq/page.tsx
│   ├── create/page.tsx
│   ├── sign-in/page.tsx
│   ├── dashboard/page.tsx
│   ├── groups/[id]/page.tsx
│   ├── i/[token]/page.tsx
│   ├── j/[openToken]/page.tsx
│   └── api/
│       ├── auth/{otp/request,otp/verify,logout,me}/route.ts
│       ├── groups/route.ts
│       ├── groups/validate-exclusions/route.ts
│       ├── groups/complete/route.ts
│       ├── groups/[groupId]/{route,archive,exclusions,draw,redraw}/route.ts
│       ├── groups/[groupId]/participants/{route,[participantId]/route,[participantId]/send-invite/route,[participantId]/rotate-token/route}/route.ts
│       ├── invite/[token]/{route,reveal,wishlist/route,wishlist/items/route,wishlist/items/[itemId]/route,reservations/[itemId]/route}/route.ts
│       └── join/[openToken]/route.ts
├── components/
│   ├── ui/               # Button, Card, Input, Dialog, Select, Tabs, Toast (Radix/Tailwind)
│   ├── wizard/           # StepOrganiser, StepParticipants, StepExclusions, StepOccasion, StepDate, StepBudget, StepMessage, StepEmail, StepOtp
│   ├── group/            # RosterTable, ExclusionEditor, DrawConfirmModal, ShareLinkBar (copy + WhatsApp)
│   ├── reveal/           # RevealCard (accessible reveal toggle + reduced-motion fallback)
│   └── wishlist/         # WishlistEditor, WishlistItemCard, ReserveButton
└── lib/
    ├── db/               # Drizzle client, schema.ts, migrations/
    ├── auth/             # otp.ts, session.ts, tokens.ts, rate-limit.ts
    ├── groups/           # metadata CRUD + M4 atomic completion + M5 draw/redraw store/service/API + route runtimes
    ├── http/             # shared bounded JSON streaming reader (1 MiB/1 KiB caps)
    ├── participants/     # roster store/service/API + invite tokens
    ├── exclusions/       # M3 exclusion store/service/API + feasibility boundary
    ├── matching/         # feasibility.ts (Hopcroft–Karp), draw.ts (randomized solver + invariants)
    ├── mail/             # provider.ts, resend.ts, console.ts, templates.ts
    └── validation/       # schemas.ts (shared Zod schemas, budgets, presets, email rules)
```

---

## 6. Matching Algorithm Design & Edge Cases

> Drawnames' actual server-side matching algorithm is **[UNKNOWN]** (`U-05`). The design below is an **independent, provably correct clean-room solver**.

### Formal Problem
Given active drawing participants $V = \{p \in P \mid p.\text{participatesInDraw} = \text{true}\}$ with $n = |V|$ and forbidden directed pairs $E_{\text{ex}} \subseteq V \times V$, find a **bijection** (derangement with exclusions) $\pi : V \to V$ such that:
$$\forall u \in V:\quad \pi(u) \neq u \quad\text{and}\quad (u, \pi(u)) \notin E_{\text{ex}}$$

### Algorithm (Two-Phase: Feasibility + Assignment Generation)
> **Approved decisions**: Separate feasibility checking (`feasibility.ts`) from assignment generation (`draw.ts`). Do **not** assume randomized Hopcroft–Karp produces uniformly random valid matchings.

1. **Build allowed bipartite graph** $G = (L, R, A)$ where $L = V$, $R = V$, and $(u_L, v_R) \in A \iff u \neq v \land (u, v) \notin E_{\text{ex}}$.
2. **Exact feasibility check** (`feasibility.ts`):
   - Run **Hopcroft–Karp maximum bipartite matching** — deterministic $O(E \sqrt{V})$ time (for $n = 500$, runs in a few milliseconds).
   - A valid draw exists **if and only if** max matching size equals $n$.
   - Called both at **exclusion-edit time** (instant UX feedback) and **inside the draw transaction**.
3. **Assignment generation & explicit randomness guarantees** (`draw.ts`):
   - **Never** treat randomized Hopcroft–Karp as uniform sampling: augmenting-path selection biases match probabilities under asymmetric or dense exclusions.
   - **Tier 1 — Exact uniform sampling (rejection sampling)**: When the feasible space is dense enough, generate uniformly random permutations via cryptographically secure Fisher–Yates (`crypto.randomInt`) and accept the first permutation containing no self-match and no excluded pair (bounded budget, e.g. up to `MAX_REJECTION_ATTEMPTS` attempts). Conditional on success, **this produces a strictly uniform draw over all valid matchings**.
   - **Tier 2 — Fallback valid solver (non-uniform)**: If rejection sampling hits its attempt cap (dense/tight exclusion graphs), fall back to a randomized backtracking / randomized augmenting-path solver seeded with `crypto.randomInt` shuffles. This **guarantees finding a valid matching whenever `feasibility.ts` returns feasible**, and we explicitly label/document the result metadata (`samplingMethod: "uniform_rejection" | "fallback_non_uniform"`).
   - **2-cycle avoidance**: Optional post-filter during Tier 1 when `avoidTwoCycles` is requested and feasible; never allowed to deadlock.
4. **Post-condition assertion + DB transaction**:
   - Assert in code: `size === n`, no self-match, no excluded pair, unique givers, unique receivers.
   - Persist inside one DB transaction after locking the owned group row `FOR UPDATE` and running separate pure `checkFeasibility()` before `generateAssignments()` or any write. Initial draw inserts current-round rows (`draw_round = 1`) and updates the group (`status = 'drawn'`, `drawnAt`, `drawRound = 1`, `updatedAt`). Redraw deletes all previous group assignment rows, inserts the next round (`draw_round = group.draw_round + 1`), updates the group's `drawnAt`/`drawRound`/`updatedAt`, and clears `participants.revealedAt` for the group while leaving `inviteStatus` unchanged.
   - **Never** log assignments in application logs or return them in organiser API responses; organiser draw/redraw responses contain no mappings or participant pairs.

### Edge Cases Handled
| Edge Case | Behavior |
|---|---|
| **$n < 3$ active drawers** | Reject with clear validation error (`minGroupSize = 3` **[DN-VERIFIED]**) |
| **$n = 3$ with any exclusion** | Disallow exclusions (`numMinExcludesMembers = 4` **[DN-VERIFIED]**) — prevents forcing a 2-cycle/deadlock |
| **Organiser opts out** (`participatesInDraw = false`) | Organiser excluded from $V$; requires $n \ge 3$ *remaining* participants |
| **Asymmetric exclusions** (A cannot draw B, B *can* draw A) | Supported naturally because $E_{\text{ex}}$ is directed; UI offers optional "Make mutual" toggle |
| **Disconnected components / forced 2-cycles** (e.g. 2 couples excluding each other in $n=4$) | Valid cross-pairings found deterministically by Hopcroft–Karp |
| **Impossible graph** (e.g. person excluded from all $n-1$ others, or Hall's Marriage Theorem violation) | Rejected immediately at `PUT /exclusions` with `422` + actionable explanation naming constrained members |
| **Scale up to $n = 500$** (**[DN-VERIFIED]** `maxGroupSize`) | Hopcroft–Karp worst-case $O(n^{2.5})$ finishes cleanly inside serverless function timeout even at $n = 500$ |
| **Duplicate names** | Internal identity is always UUID; duplicate participant names are rejected case-insensitively after trimming (canonical shared rule), not merely warned about |
| **Redraw after reveal** | Organiser must confirm reset; replaces all `assignments` atomically, increments `draw_round`, clears `revealed_at` |

---

## 7. Authentication, Authorization & Security Strategy

### Two Distinct Access Models
1. **Organisers / Returning Users — Passwordless Email OTP** (mirrors **[DN-VERIFIED]** UX, hardened **[DECISION]**):
   - **6-digit numeric OTP** (`crypto.randomInt(0, 1_000_000)`), **10-minute TTL**, single-use (`consumed_at`), max **5 verification attempts** per challenge, and a 60-second resend cooldown.
   - Stored as `HMAC-SHA256(OTP_SECRET, "otp:" + purpose + ":" + normalizedEmail + ":" + code)` (never plaintext); purpose binding prevents cross-purpose replay.
   - **Anti-enumeration**: `/api/auth/otp/request` returns the same `200 { status: "sent", cooldownSeconds, expiresInSeconds }` shape whether the account exists or not.
   - **Rate limiting** via `rate_limits` table: per-email 5 requests/hour plus the 60-second challenge cooldown; per-IP 20 requests/hour and 30 verification attempts per 15 minutes → `429` with retry information.
   - **Session cookie**: random 256-bit token; only `HMAC-SHA256(SESSION_SECRET, "token:session:" + token)` is stored in `sessions.token_hash`, sent as `HttpOnly; Secure; SameSite=Lax; Path=/`, 30-day rolling TTL.
   - **Optional Phase 2**: Google OAuth (open-source `arctic`) linked by verified email.

2. **Participants — Zero-Account Capability Invite Links** (**[DECISION]**):
   - Each participant gets a unique 256-bit random URL token (`/i/<token>`). Only `HMAC-SHA256(INVITE_TOKEN_SECRET, "token:invite:" + token)` is stored in `participants.invite_token_hash`; raw tokens are revealed once and never logged.
   - Open join tokens use the same domain-separated scheme with the `open_join` domain and `INVITE_TOKEN_SECRET`.
   - Token grants **strictly scoped access** to: group basics, own reveal result (once drawn), own wish list CRUD, and anonymous reservation on assigned recipient's wish list.
   - Organiser can **rotate** any leaked invite token (`/rotate-token`) without affecting other participants.
   - **Privacy wall**: Even the **organiser** cannot call `/api/invite/:token/reveal` for another participant, and **no** organiser endpoint returns `assignments` rows!

### Defense-in-Depth Checklist
- **CSRF protection**: `SameSite=Lax` cookies + strict `Origin`/`Host` verification helper on all mutating `/api/*` routes.
- **No PII in third-party pixels**: Zero ad trackers/Facebook/Pinterest pixels (explicit improvement over **[DN-VERIFIED]** finding in `research/05`).
- **No embedded API keys**: All secrets live strictly in server environment variables (`DATABASE_URL`, `SESSION_SECRET`, `OTP_SECRET`, `INVITE_TOKEN_SECRET`, `RESEND_API_KEY`).
- **XSS / URL injection**: React escaping + strict URL scheme check (`http:` / `https:` only) on wish-list item links + CSP headers.
- **Wishlist reservation privacy**: Owner endpoint explicitly projects columns without `gift_reservations`.
- **Clean draft handling**: Wizard draft in `sessionStorage` is cleared immediately on successful atomic completion (`POST /api/groups/complete`); one-time invitation URLs are held only in React memory and never written to `sessionStorage`, history, or error messages. A dedicated sign-out UI/flow that also clears drafts is not implemented yet.
- **Optional bot protection**: Add Cloudflare Turnstile (free tier) to `/api/auth/otp/request` and `/api/join/:openToken` if spam appears.

---

## 8. Deployment Architecture (Zero-Cost Production Ready)

```mermaid
flowchart LR
    User["Users (Desktop & Mobile)"] -->|HTTPS| Vercel["Vercel Hobby (Next.js SSR + API)"]
    Vercel -->|TLS / Pooled URL| Neon["Neon Free Tier (PostgreSQL)"]
    Vercel -->|HTTPS API| Resend["Resend Free Tier (Email)"]
    GH["GitHub Repo + Actions"] -->|CI: lint, typecheck, Vitest, Playwright| Vercel
    GH -->|Manual / CD| Migrate["drizzle-kit migrate"]
    Migrate --> Neon
```

- **Local Development**: `pnpm dev` + local PostgreSQL (Docker Compose) + **Mailpit** (catches OTP/invite emails locally at zero cost) + `.env.local`.
- **Staging / PR Previews**: Vercel automatic preview deploy + Neon ephemeral database branch per PR (free!).
- **Production Free-Tier Limits & Scaling Path**:
  - Vercel Hobby: generous for community/team Secret Santa usage; upgradeable to Pro or **self-hosted Docker** on any VPS/Fly.io/Railway with zero code changes (standard Next.js standalone build!).
  - Neon Free: 0.5 GB easily stores tens of thousands of groups & participants (each 20-person group is only ~5–10 KB of rows).
  - Resend Free (3,000 emails/mo): ~100–300 groups/mo via email; **open/copy/WhatsApp share links** allow unlimited free usage beyond email quota.
  - **Observability**: Structured JSON server logs (never logging OTPs, tokens, or assignments) + optional Sentry free tier.

---

## 9. Phased Implementation Roadmap

| Phase | Milestone | Deliverable | Verification Gate |
|---|---|---|---|
| **4.5 — Bootstrap** | Repo & DB setup | Next.js + TS + Tailwind + Drizzle + Neon/Docker + Mailpit + Zod + Vitest/Playwright | `lint`, `typecheck`, DB migration, health check pass |
| **5A — Auth & Core Engine** | OTP auth + Matching engine | `/api/auth/*`, DB sessions, rate limiter, Hopcroft–Karp `feasibility.ts` + `draw.ts` | Unit tests covering $n=3..500$, opt-out, asymmetric, forced 2-cycle, impossible graphs, no self/excluded draws |
| **5B — Group Management API** | Authenticated group lifecycle | Transactional metadata create, organiser-scoped paginated list, private details, editable-state PATCH, idempotent archive; no delete | Unit contracts pass; PostgreSQL integration and E2E remain pending |
| **5C — Wizard & Organiser Operations** | Creation UX and group operations | `/create`, `/dashboard`, `/groups/[id]`, participant CRUD, exclusion editor, draw/redraw, copy/WhatsApp/email invites, `/j/[openToken]` | E2E: create group, edit exclusions (valid + impossible), add/remove member, run draw, verify organiser cannot see matches |
| **5D — Reveal & Wish Lists** | Private reveal + Wish lists | `/i/[token]` reveal card, recipient wish list, own wish list editor, anonymous gift reservations | E2E: two participants reveal privately, reserve gifts anonymously, owner cannot see reserver |
| **5E — Polish & Deploy** | Accessibility, security audit, prod deploy | CSP/Origin headers, responsive QA (375px & 1280px), error boundaries, seed/demo mode, Vercel + Neon deploy | Full CI green, live smoke test with test emails |
| **6 — Phase 2 Enhancements** | Optional parity features | Wish-list-only groups, reuse-last-year auto-exclusions, CSV bulk paste import, Google OAuth, anonymous giver↔receiver Q&A, static FAQ/AI helpdesk | Feature-flagged PRs |

---

## 10. Resolved Decisions (M1/M2/M3/M4/M5 Reconciliation)

1. **Stack**: Approved — **Next.js App Router, TS, Tailwind/shadcn, Drizzle + PostgreSQL (Neon), Resend, Vercel**.
2. **OTP format**: Resolved — **6-digit numeric OTP**, 10-minute TTL, single-use verification, purpose binding.
3. **Organiser match visibility**: Resolved — strict privacy; organisers can never see other participants' secret assignments.
4. **Exclusion mode default**: Resolved — `mutual` default with optional `one_way`; `participantIds` + canonical `{ giverId, excludedId, direction }` contract; `previous_draw` unsupported; `wishlist_only` does not enter draw/exclusion workflows.
5. **Email setup**: Resolved — Mailpit/console provider locally, Resend interface for production.
6. **Shared validation limits**: Resolved for M1 — names 1–32 chars, group names 1–64 chars, group budget cap ₹50,000, 11 researched occasion presets, real calendar dates, non-empty 2,048-char invitation messages, case-insensitive duplicate participant-name rejection.
7. **Participant & invite-token lifecycle**: Resolved for M2 — roster create/update/delete only in `draft`/`open`; safe projection uses `hasEmail` and never returns email addresses, token hashes, assignments, or raw tokens outside `inviteUrl`; creating a participant issues a fresh HMAC-hashed invite token; `rotate-token` is allowed for non-archived groups and replaces the stored hash in a transaction intended to invalidate the previous link (live PostgreSQL verification pending); the organiser participant can be listed/updated/opted out but not deleted; public create/update input cannot set `isOrganiser`.
8. **Exclusions & feasibility**: Resolved for M3 — public stateless `POST /api/groups/validate-exclusions` (same-origin, IP rate-limited via existing fixed-window limiter, strict schema, 5,000 rules/1 MiB bounds, no session/persistence) and organiser `PUT /api/groups/:groupId/exclusions` (owned `draft`/`open` draw groups only; `none` requires empty rules; `manual` rows replaced atomically under group-row `FOR UPDATE`; active-drawer membership; pure `checkFeasibility()` before writes; `422` direct feasibility body; canonical deterministic rules; `previous_draw` rows preserved; assignments untouched). Group `PATCH excludeMode: none` clears manual rows, and participant opt-out (`true → false`) deletes giver/receiver exclusions in the same transaction. No schema/migration changes were needed; live PostgreSQL verification remains pending.
9. **Atomic wizard completion**: Resolved for M4 — `POST /api/groups/complete` requires an authenticated session, same-origin/CSRF protection, strict schema validation (required event date, budget, and invitation message; 3–500 named participants; local `clientId`s; exactly one organiser with no client-supplied email), and a 1 MiB body cap. Organiser identity/email come only from the session. Pure `checkFeasibility()` runs before token generation/writes and returns the direct M3-style `422` when infeasible. Server participant UUIDs map `clientId` references and `expandExclusionRules()` maps canonical rules to chunked `source = 'manual'` inserts. Group, organiser, other participants, and exclusions persist in one transaction; every participant receives a unique HMAC-hashed invite token whose raw value appears only once in the `201` `inviteUrl`. Responses omit emails, user IDs, token hashes, and assignments; no emails are sent. The wizard holds completion only in React memory, clears the sessionStorage draft, stops autosave, and guards navigation/resubmission. Request-level idempotency is deferred: ambiguous network/server/malformed failures preserve the draft, warn that completion may have succeeded, and are not auto-retried; token rotation recovers lost links. Existing metadata-only `POST /api/groups`, auth/OTP/session code, matching engine, and schema/migrations are unchanged; live PostgreSQL verification remains pending.
10. **Draw and redraw**: Resolved for M5 — additive migration `0003_add_group_draw_round` adds `groups.draw_round` (`NOT NULL DEFAULT 1`, `CHECK (draw_round >= 1)`); `assignments` remains current-round-only. `POST /api/groups/:groupId/draw` accepts strict `{}` for owned `draft`/`open` `draw` groups and returns `200 { status: "drawn", drawnAt, count }`; `POST /api/groups/:groupId/redraw` accepts strict `{ confirmReset: true }` for owned `drawn` `draw` groups and returns `200 { status: "drawn", drawRound }`. `notifyParticipants` and unknown fields are rejected; no emails/notifications are sent. Both endpoints lock the owned group row `FOR UPDATE` inside one transaction, load active drawers and all persisted exclusion rows as directed `one_way` input (preserving `previous_draw` rows), run pure `checkFeasibility()` before `generateAssignments()` or writes, and return direct `422` feasibility failures without changing state. Draw sets `status='drawn'`, `drawnAt`, `drawRound=1`, and `updatedAt`; redraw replaces all group assignments, increments `drawRound`, refreshes `drawnAt`/`updatedAt`, clears group participants' `revealedAt`, and leaves `inviteStatus` unchanged. Lifecycle errors are `wishlist_only` `400 GROUP_INVALID_SETTINGS`, already `drawn` `409 GROUP_ALREADY_DRAWN`, `draft`/`open` redraw `409 GROUP_NOT_DRAWN`, and `archived` `409 GROUP_NOT_EDITABLE`. Responses omit all assignment data/mappings; `GroupRecord` and group/list/detail projections are unchanged; `src/lib/matching/**` is unchanged. Unit/API/store tests use fakes and fake transaction stubs; live PostgreSQL migration/rollback/locking and browser E2E remain unverified.

11. **Sign-in, dashboard, group console, invitation acceptance & optional invite delivery**: Resolved for M6 (2026-12-23) — `/sign-in`, `/dashboard`, `/groups/[id]`, and `/i` implemented; `GET /api/groups/:groupId/exclusions` enforces ownership; invitation links use `/i#<token>` with `POST /api/invitation/{resolve,accept}` JSON bodies (accountless, idempotent, never reveals assignments or modifies `revealedAt`); optional `POST /api/groups/:groupId/participants/:pid/send-invite` rotates token before sending and records metadata-only `invite_deliveries` (`drizzle/0004_add_invite_deliveries.sql`, generated but not applied); `console` mail is forbidden in production; OTP behavior is unchanged with low-risk session/redirect/cookie hardening. Open join and Phase 5D remain deferred. Unit tests pass (`357/357`), `typecheck`/`lint`/`build` pass, and Playwright (`tests/e2e/m6-flows.spec.ts` + `health.spec.ts`) passes `10 passed, 2 skipped, 0 failed` (2 authenticated DB-session tests skipped); live PostgreSQL verification remains pending.
12. **Database integration & deployment readiness (Phase 5C.1)**: Added static migration/schema consistency tests (`tests/unit/migrations-consistency.test.ts` verifying `0000`–`0004` + journal/snapshots + 12 tables), PostgreSQL integration & concurrency test suite (`tests/integration/*.test.ts` via `vitest.integration.config.ts` and `npm run test:integration`, guarded by `TEST_DATABASE_URL`), `connectionTimeoutMillis: 10_000` + `closeDbPool()` in `src/lib/db/index.ts`, `Cache-Control: private, no-store` on `/api/health`, and `docs/deployment.md`. Live PostgreSQL execution (`npm run test:integration`) remains **NOT VERIFIED** in this workspace because no local PostgreSQL/Docker or `TEST_DATABASE_URL` is configured here.

Remaining implementation decisions after M6 (open-join lifecycle, Phase 5D reveal/wishlists/reservations) are tracked as future milestones.
