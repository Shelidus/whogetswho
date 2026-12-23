# PROJECT STATUS — Secret Santa Planner

## Goal

The public-boundary DrawNames investigation and clean-room requirements documentation are complete. Development is in progress on an independent full-stack Secret Santa platform; proprietary assets, branding, and code are not used.

## Constraints

- Token budget: concise outputs; no full HTML or minified JS dumps.
- No private accounts, no real invitations/emails, no OTP/credential/auth bypass, no copying proprietary assets/code/branding.
- All embedded API keys and credentials redacted (`<REDACTED>`) in all reports.
- All findings classified as **VERIFIED**, **INFERRED**, or **UNKNOWN**.
- Existing evidence files preserved untouched.

## Environment / REA Status

- REA MCP connected: `rea` server 6.7.0 (`rea-agents` 6.7.0), 207 tools.
- `reverse-engineer-anything` skill loaded.
- Headless Chrome `155.0.8059.85` live at CDP endpoint `http://127.0.0.1:9222`.
- Cached JS assets intact at `C:/Users/shelidus.r/AppData/Local/Temp/opencode/dn-assets` (35 files).
- Exported REA evidence bundle intact at `C:/Users/shelidus.r/AppData/Local/Temp/opencode/rea-evidence-20261219.json` (~8.76 MB).

## Progress

### Phase 1 — Reconnaissance (completed)

- [x] REA connection confirmed; browser target verified (`ev_ac6b5ed6...`).
- [x] Homepage & 17+ public routes mapped (`research/bundle_scan_summary.json`, `research/page_configs_summary.txt`, `research/more_configs.txt`).
- [x] Generator flow captured desktop + mobile from step 1 through step 9 OTP gate (`research/screenshots/`).
- [x] Secondary public flows captured: `/new-celebration`, `/make-wish-lists`, `/my-wish-lists/create`, `/retrieve`, `/account/sign-in`.
- [x] Inline config/domain model extracted (`research/modelconfig_detail.json`, `research/page_configs.json`).
- [x] Runtime exclusions flow captured (`research/exclusions_continue_log.json`, `research/checkexcludes_meta.json`).

### Phase 2 — Targeted Static Analysis & Public Gaps (completed)

- [x] Static analysis of 35 cached JS bundles (`research/static_bundle_index.txt`, `research/static_core_details.txt`, `research/static_core_details2.txt`): API payloads, validation rules, HTTP status error handling, `sessionStorage` draft lifecycle, and 9-step generator state machine extracted.
- [x] Public `/gift-finder` and `/faq` pages captured and summarized (`research/screenshots/desktop-gift-finder.png`, `research/screenshots/desktop-faq.png`, `research/page_gift_finder.json`, `research/page_faq.json`).

### Phase 3 — Deliverables (completed)

All six research reports generated in `research/` (redacted, VERIFIED/INFERRED/UNKNOWN tagged):

- [x] `research/01-executive-summary-and-scope.md`
- [x] `research/02-user-flows-and-ux.md`
- [x] `research/03-domain-model-and-business-rules.md`
- [x] `research/04-api-contracts-and-state-machine.md`
- [x] `research/05-technical-architecture-and-security.md`
- [x] `research/06-mvp-blueprint-and-unknowns.md`

### Phase 4 — Architecture & Technology Selection (approved)

- [x] Read `PROJECT_STATUS.md` and all six research reports.
- [x] Designed clean-room architecture in `docs/architecture.md`.
- [x] Approved decisions recorded: Next.js App Router + TS + Tailwind + shadcn/ui + Zod + Drizzle ORM + PostgreSQL (Neon) + Vercel; 6-digit OTP (10-min TTL); strict organiser privacy (never sees secret assignments); mutual exclusions default with optional one-way toggle; Mailpit/console adapter locally + Resend interface for production; separated feasibility checking & assignment generation with explicit randomness guarantees.

### Phase 4.5 — Project Bootstrap (completed)

- [x] Project scaffolded in workspace root (`package.json`, `tsconfig.json`, `next.config.ts`, `postcss.config.mjs`, `components.json`, `.gitignore`, `docker-compose.yml`).
- [x] Dependencies installed via `npm install` (423 packages, Next.js `16.5.3`, React `19.3.1`, Tailwind `4.3.5`, Drizzle `0.45.4`, Zod `4.6.7`, Vitest `5.1.2`, Playwright `1.66.1`).
- [x] Environment template (`.env.example`, zero real credentials) & lazy Zod validator (`src/lib/env.ts`).
- [x] Database schema & initial migration generated (`src/lib/db/schema.ts`, `src/lib/db/index.ts`, `drizzle/0000_smart_mole_man.sql` — 11 tables, constraints, unique indexes, FKs).
- [x] Pluggable `MailProvider` interface (`src/lib/mail/provider.ts`: `console`, `mailpit` placeholder, `resend` REST API).
- [x] Foundation app shell & health endpoint (`src/app/layout.tsx`, `src/app/globals.css`, `src/app/page.tsx`, `src/app/api/health/route.ts`).
- [x] Linting, formatting, and testing configured (`eslint.config.mjs`, `.prettierrc`, `.prettierignore`, `vitest.config.ts`, `playwright.config.ts`, `tests/unit/foundation.test.ts`, `tests/e2e/health.spec.ts`).
- [x] `README.md` with local setup, migration, script, and deployment instructions.
- [x] Verified: `npm run db:generate` ✅, `npm run typecheck` ✅, `npm run lint` ✅ (0 errors, 1 minor unused-arg warning in Mailpit placeholder), `npm run format` ✅, `npm run test` ✅ (2/2), `npm run build` ✅.
- [ ] Not yet executed (requires runtime env): `npm run db:migrate` (needs Neon or local Postgres `DATABASE_URL`) and `npm run test:e2e` (needs Playwright browser install).

### Phase 5 — Clean-Room Implementation (in progress)

- [x] **Phase 5A (part 1) — Matching Engine** (DB- and UI-independent):
  - `src/lib/matching/types.ts` — typed inputs, errors, Hall bottleneck witness, explicit `SamplingMethod`.
  - `src/lib/matching/graph.ts` — directed bipartite graph builder (`mutual` default, `one_way` optional, input validation).
  - `src/lib/matching/feasibility.ts` — deterministic Hopcroft–Karp exact feasibility check ($O(E\sqrt{V})$) + Hall's Marriage Theorem witness diagnostics.
  - `src/lib/matching/draw.ts` — separate CSPRNG (`crypto.randomInt`) assignment generator: Tier 1 exact uniform Fisher–Yates rejection sampling (`uniform_rejection`), Tier 2 shuffled Hopcroft–Karp fallback (`fallback_non_uniform`, explicitly labeled non-uniform), optional `avoidTwoCycles`, strict post-condition `verifyAssignments`.
  - `src/lib/matching/README.md` — randomness guarantees & uniformity proof sketch.
  - `tests/unit/matching.test.ts` — 26 tests passing (validation, feasibility, Hall witness, unique forced cycle fallback, `avoidTwoCycles`, corrupted-assignment verifier, `n=500` performance, empirical uniformity checks on `n=3`/`n=4`, 250 random mutual/one-way fuzz graphs).
  - Verified: `typecheck` ✅, `lint` ✅ (0 errors, 1 pre-existing warning in `mail/provider.ts`), `test` ✅ (28/28 in 1.18s; matching suite 385ms), `build` ✅.
- [x] **Phase 5A (part 2) — Security Hardening & API Foundations**:
  - Trusted-proxy-aware client IP extraction (`TRUSTED_PROXY_HOPS`, default `0`; forwarded addresses are ignored unless proxy hops are explicitly configured). IP-based OTP throttles are skipped for unknown IPs; per-email and per-challenge limits remain active. Strict browser Origin/Referer + Fetch Metadata checks are enforced.
  - OTP requests reserve challenges under a PostgreSQL advisory lock; only successfully delivered challenges become verifiable. Failed deliveries are marked unusable and request quotas refunded for a retry.
  - Assignment and exclusion participant references now use composite same-group foreign keys. New forward migration: `drizzle/0002_productive_karen_page.sql` (generated, not applied to a database).
  - Per-response nonce CSP via the Next.js 16 `src/proxy.ts` convention; development-only `unsafe-eval`, no `unsafe-inline`. The root layout awaits `connection()` so Next can attach the nonce; all app pages are dynamic rather than statically prerendered.
  - Added unit coverage for proxy header spoofing/missing IP, Origin policy, OTP concurrency/delivery failure, schema FK metadata, and CSP directives.
  - Verified: `npm run typecheck` ✅, `npm run lint` ✅, `npm run test` ✅ (59/59), `npm run build` ✅, `npm run db:generate` ✅.
  - Not run: `npm run db:migrate`, `npm run test:e2e`, and real SMTP/provider delivery. Same-group FK behavior is covered by schema metadata tests; database-level insertion rejection remains unverified until migration is applied and an integration test is run.
- [x] **Phase 5B (API scope) — Group Management APIs**:
  - Added authenticated metadata-only create/list/detail/update/archive endpoints. Creation takes organiser identity from the session, is transaction-backed, and starts the group in `open` status.
  - Listing is owner-scoped, paginated (`page`, `limit`), newest first, and includes participant counts. Detail and mutations enforce ownership; inaccessible group IDs return 404.
  - Updates allow only editable metadata while status is `draft` or `open`. Archival is idempotent and preserves group/history rows. No deletion endpoint was added because historical deletion is not authorized by the approved domain rules.
  - Safe participant detail projections omit email/token data; group responses never include assignments. Group mutations use the shared Origin/CSRF policy.
  - Added focused API-handler tests for create/auth/CSRF/validation/budget, pagination and owner isolation, edit lifecycle, archive/history preservation, assignment secrecy, and generic store failure responses.
  - Verified: `npm run typecheck` ✅, `npm run lint` ✅, `npm run test` ✅ (74/74 across 8 files), `npm run build` ✅, `git diff --check` ✅.
  - API contracts: `docs/api-groups.md`. Metadata-only creation is intentional: participant/exclusion management and frontend wizard work remain out of scope.
- [x] **Phase 5B.1 — Wizard Foundation**:
  - `/create` renders the client `WizardShell` (`src/app/create/page.tsx`) with route-level responsive styles in `src/app/create/wizard.css`.
  - Central typed draft state in `src/lib/wizard/state.ts` (9-step catalogue, reducer, patch/reset/hydrate, guarded serialization and parsing) plus pure URL/step helpers in `src/lib/wizard/navigation.ts`.
  - Wizard shell provides a progress indicator, nine-step navigation, Back/Continue controls disabled at the first/last step, `?step=` history navigation with `popstate` handling, `sessionStorage` draft restoration, and `next/link` home navigation.
  - Hydration runs through the shell reducer rather than synchronous state updates in an effect; draft values are preserved across step navigation and reloads, and invalid stored fields are filtered.
  - Added `tests/unit/wizard.test.ts` (16 tests): step transitions/clamping, value preservation, patch/hydrate/reset, serialization round-trip, malformed-draft filtering, and URL step parsing/resolution/updating.
  - Verified: `npm run typecheck` ✅, `npm run lint` ✅ (0 errors, 0 warnings), `npm run test` ✅ (90/90 across 9 files), `npm run build` ✅, Prettier check on touched files ✅, `git diff --check` ✅.
  - Scope limited to the foundation: the nine step forms remain placeholders; no API, database schema, auth, matching-engine, or Phase 5C changes were made. Browser E2E visual/interaction verification was not run.
- [x] **Phase 5B (frontend) — Nine-Step Creation Wizard**:
  - Implemented all nine step forms (`step-organiser.tsx`, `step-participants.tsx`, `step-exclusions.tsx`, `step-event.tsx`, `step-event-date.tsx`, `step-budget.tsx`, `step-message.tsx`, `step-email.tsx`, `step-confirm.tsx`) using research-supported labels, fields, constraints, and validation messages.
  - Added `catalog.ts`, `model.ts`, `validation.ts`, `review.ts`, `persistence.ts`, and `api.ts` under `src/lib/wizard/`. Central state now tracks exclusion mode/direction; OTP codes are never serialized or restored from browser storage.
  - Per-step validation covers organiser/participant names (including duplicate/email-like checks and 3–500 participant rules), mutual/one-way exclusions with matching-feasibility checks, 11 event presets and celebration-name rules, calendar date validation, occasion/budget limits (up to ₹50,000), message rules (up to 2,048 chars), client email checks, and 6-digit OTP format. Reachability/completion helpers block invalid forward/direct navigation; blocked sidebar clicks jump to the earliest incomplete step and focus its errors.
  - `WizardShell` now connects all forms to central state with Back/Continue, safe `?step=` history/popstate handling, value preservation, reload draft restoration, focus management, responsive layout, and honest autosave-failure messaging. Confirmation provides full review with Edit links, explicit OTP request/verify actions with cooldown and stale-email/401 reset handling, metadata-only `POST /api/groups` save, and an explicit verification/persistence boundary note.
  - Extended `src/app/create/wizard.css` with MerryMeet-branded responsive styles for forms, option cards, exclusions, review, alerts, success, focus states, and reduced-motion support.
  - Added `tests/unit/wizard-validation.test.ts` and `tests/unit/wizard-flow.test.ts`, and extended `tests/unit/wizard.test.ts`: 125 tests across 11 files cover catalog/formatting, model/exclusions, per-step validation, reachability/progress/review, draft persistence, navigation safety, and mocked OTP/group API contracts.
  - Verified: `npm run typecheck` ✅, `npm run lint` ✅ (0 errors, 0 warnings), `npm run test` ✅ (125/125 across 11 files), `npm run build` ✅, Prettier check on touched files ✅, `git diff --check` ✅.
  - Backend-dependent / not implemented: no participant or exclusion persistence APIs and no wizard draft-submission/completion API exist, so saving creates metadata-only groups (`participantCount: 0`) and does not store participants, exclusions, or invitations. No schema, migration, or API endpoint changes were made; real email delivery, OTP bypass/simulation, and full post-verification setup remain out of scope.
- [ ] **Phase 5C: Organiser dashboard, participants, exclusions, draw/redraw, invite links.**
  - [x] **Phase 5C M1 — Contract Reconciliation & Shared Domain Helpers** (2026-12-22):
    - Canonical exclusion mapping in `src/lib/validation/exclusions.ts` and shared schema exports: `participantIds`, `{ giverId, excludedId, direction }` (`mutual`/`one_way`), pure expansion to directed persistence rows, reconstruction back to canonical rules, defensive rejection of duplicate/overlapping/self rules and duplicate directed rows, and canonical round-trip helper. Directed row storage is lossy: reciprocal rows reconstruct as `mutual`; opposite one-way edges canonicalize to mutual after a round trip.
    - Reconciled shared validation in `src/lib/validation/schemas.ts`: participant/organiser names 1–32, group names 1–64, group budget cap ₹50,000 (5,000,000 paise) on all group schemas while wishlist item prices retain their separate ₹5,00,000 cap, 11 researched occasion presets, real `YYYY-MM-DD` event dates, trimmed non-empty invitation messages up to 2,048 chars, case-insensitive duplicate participant-name rejection, duplicate participant-ID rejection, exclusion minimum of 4 active drawers, and rejection of unsupported `previous_draw`; `wishlist_only` groups require `excludeMode: "none"` and no exclusions.
    - Metadata API compatibility: existing `POST/PATCH /api/groups` keep `eventDate`/`description` nullable/optional, validate real dates and non-empty messages when supplied, and reject invalid mode/type combinations (`wishlist_only` cannot switch to `manual`). The canonical wizard completion contract requires a non-null real event date and non-empty message; future completion/persistence must enforce that end-to-end.
    - Wizard integration (`src/lib/wizard/validation.ts`, `catalog.ts`, `model.ts`): consumes shared schemas, constants, duplicate-name helper, exclusion validation helper, and the 11-preset catalog without changing matching-engine code or existing wizard behavior/messages.
    - Documentation: `docs/architecture.md` and `docs/api-groups.md` document canonical contracts, 6-digit OTP (10-minute TTL, purpose binding, 5 attempts, 60-second cooldown, per-email/per-IP throttling, single-use verification), domain-separated HMAC-SHA256 capability-token/session/invite/open-join/OTP hashing, duplicate-name rejection, unsupported `previous_draw`/`wishlist_only` rules, and existing versus proposed endpoints.
    - Tests: added `tests/unit/domain-contracts.test.ts` (11 focused tests) covering mutual/one-way expansion/reconstruction/canonicalization, duplicate/overlap/self rejection, `participantIds` membership/size/duplicates, name/group/budget boundaries, 11 presets, date/message validation, duplicate-name rejection, unsupported `previous_draw`, and `wishlist_only` modes/exclusions. Full suite: 136 tests across 12 files; existing matching tests remain unchanged and passing.
    - Verified: `npm run typecheck` ✅, `npm run lint` ✅, `npm run test` ✅ (136/136 across 12 files), `npm run build` ✅, Prettier check on touched files ✅, `git diff --check` ✅.
    - Boundaries: no API routes, database schema changes, migrations, auth/OTP implementation changes, matching-engine changes, emails/external services, or M2+ work. Live PostgreSQL integration and browser E2E remain unverified.
  - [x] **Phase 5C M2 — Participant CRUD & Invitation-Token Issuance** (2026-12-22):
    - Added `src/lib/participants/` domain module and organiser-scoped routes: `GET/POST /api/groups/[groupId]/participants`, `PATCH/DELETE /api/groups/[groupId]/participants/[participantId]`, and `POST /api/groups/[groupId]/participants/[participantId]/rotate-token`.
    - Roster create/update/delete is allowed only for owned `draft`/`open` groups; drawn and archived groups are read-only for roster changes, and listing remains available in all owned statuses. Token rotation is allowed for owned non-archived groups (`draft`/`open`/`drawn`), allowing a leaked invite link to be invalidated after a draw without changing assignments; archived groups return `409`.
    - Participant projections return `{ id, name, hasEmail, participatesInDraw, isOrganiser, inviteStatus, createdAt }`; emails, `inviteTokenHash`, `userId`, `revealedAt`, and assignment data are omitted. Create/update inputs are strict Zod schemas that cannot set `isOrganiser` or token fields; emails normalize lowercase and can be cleared with `null`.
    - Duplicate names are rejected case-insensitively after trimming within a group; creates are capped at 500 participants including the organiser. The organiser participant can be listed/updated/opted out and have its token rotated but cannot be deleted (`409 PARTICIPANT_ORGANISER_PROTECTED`); assignment-bearing participants are defensively protected (`409 PARTICIPANT_HAS_ASSIGNMENTS`). Cross-group participants are isolated by `(groupId, participantId)` scoping and return generic 404s. Mutations require session auth and same-origin/CSRF checks.
    - Invite tokens use existing `createInviteToken` / HMAC-SHA256 helpers (`token:invite:<token>`). Only the 64-hex token hash is persisted; raw tokens are returned only inside `inviteUrl` (`<appOrigin>/i/<token>`, built with the URL API from an `http`/`https` origin validated with no credentials, path, query, or fragment) on create/rotation. Rotation passes the replacement hash to a single transaction-backed update intended to invalidate the prior link. No raw tokens, hashes, emails, or database details are logged or returned in errors.
    - Drizzle store mutations are coded to run inside transactions with group-row `FOR UPDATE` locking to serialize status checks, the participant cap, duplicate-name checks, and token replacement. Actual PostgreSQL locking, isolation, and rollback behavior remain unverified (see verification boundaries). Participant name normalization is deterministic (trim, NFC, locale-independent lowercase), and participant UUID path parameters are normalized before comparison. No schema or migration changes were made; existing matching tests remain unchanged.
    - Tests: added `tests/unit/participants-api.test.ts` (13 focused tests) covering create/list/update/delete safe projections, token generation/verification/hash-only storage, validation/strictness/limits/duplicates, deterministic name normalization, uppercase UUID self-update handling, app-origin validation and URL construction, organiser-participant protection and opt-out, draft/open-only roster mutations, non-archived token rotation and old-token invalidation, wrong-group isolation, auth/CSRF rejection, assignment protection, and generic failure handling. Its transaction-wrapper test only forces a fake pre-write error and proves transaction entry/failure propagation; it does not prove PostgreSQL rollback, locking, or concurrency. Added focused `appOriginSchema` and participant-name normalization tests in `tests/unit/foundation.test.ts` and `tests/unit/domain-contracts.test.ts`. All participant tests use handler/store fakes; no PostgreSQL query or rollback was exercised.
    - Verified: `npm run typecheck` ✅, `npm run lint` ✅ (0 errors, 0 warnings), `npm run test` ✅ (151/151 across 13 files), `npm run build` ✅ (participant routes compiled), Prettier check on touched files ✅, `git diff --check` ✅.
    - Documentation: updated `docs/api-groups.md`, `docs/architecture.md`, and `PROJECT_STATUS.md` with implemented endpoint contracts, lifecycle rules, projections, and boundaries.
    - Boundaries: no email delivery/send-invite route, exclusion management/feasibility APIs (M3), open join links, draw/redraw (M5), dashboard/group UI (M6), reveal/wishlists/reservations (5D), auth/OTP changes, schema/migrations, or matching-engine changes. Live PostgreSQL integration and browser E2E remain unverified.
  - [x] **Phase 5C M3 — Exclusions & Feasibility Validation** (2026-12-22):
    - Added public `POST /api/groups/validate-exclusions` and organiser `PUT /api/groups/:groupId/exclusions` with thin App Router handlers backed by `src/lib/exclusions/`.
    - Public validation is stateless, requires same-origin requests, uses a configurable IP fixed-window rate limit (default 60 requests/60s via existing `consumeRateLimit`/PostgreSQL rate-limit store; `Retry-After`; `429 RATE_LIMITED`), preserves opaque local IDs, enforces strict schemas plus 5,000-rule/1 MiB bounds, and returns `200 { feasible: true }` or `422 { feasible: false, reason, code?, bottleneck? }` without touching persistence or assignment generation.
    - Organiser replacement supports `none` (empty rules required) and `manual`; wishlist-only groups return `400 GROUP_INVALID_SETTINGS`; owned `draft`/`open` groups only (drawn/archived `409 GROUP_NOT_EDITABLE`; missing/foreign `404 GROUP_NOT_FOUND`); rule UUIDs normalize lowercase and must reference active same-group drawers; pure `checkFeasibility()` runs before writes and returns `422` without changes if infeasible; manual rows are replaced atomically inside a transaction with group-row `FOR UPDATE`, chunked `expandExclusionRules()` inserts using `source = 'manual'`, `previous_draw` rows preserved, and canonical reconstructed rules returned deterministically; `200 { feasible: true, rules }`.
    - Compatibility fix A: group `PATCH` switching `excludeMode` to `none` locks the owned group row and deletes manual exclusion rows in the same transaction, preserving metadata contracts.
    - Compatibility fix B: participant `PATCH` changing `participatesInDraw` from `true` to `false` deletes exclusion rows where the participant is giver or receiver in the same transaction, preserving M2 response/name/delete/organiser/token behavior.
    - Validation hardening: `updateExclusionsSchema` is strict and rejects `none` with non-empty rules; `validateExclusionsSchema`/rule schemas are strict with `MAX_EXCLUSION_RULES = 5000`; wizard callers and existing M1 exclusion semantics remain compatible. Calls `checkFeasibility()` only; never calls `generateAssignments()` or reads/writes/returns assignments. No schema migration was added because existing exclusion tables/checks/FKs/indexes and `exclude_mode` cover M3.
    - Tests: added `tests/unit/exclusions-api.test.ts` (public/organiser HTTP contracts, validation, rate limiting, canonicalization, infeasible 422, auth/origin/ownership, generic 500s), `tests/unit/exclusions-store.test.ts` (fake Drizzle transaction: lock/delete/insert chunking/canonical output/pre-write feasibility, invalid membership/no writes, transaction error propagation, assignment-solver isolation), and `tests/unit/exclusions-compat.test.ts` (group cleanup under lock and participant opt-out cleanup via fake transactions). Extended `tests/unit/groups-api.test.ts` for `excludeMode: none` PATCH compatibility. Fake transaction tests prove only builder calls/order/error propagation, not live PostgreSQL rollback, row-lock blocking, or constraints.
    - Verified: `npm run typecheck` ✅, `npm run lint` ✅, `npm run test` ✅ (191/191 across 16 files), `npm run build` ✅ (new routes compiled), Prettier check on touched files ✅, `git diff --check` ✅.
    - Documentation updated: `docs/api-groups.md`, `docs/architecture.md`, `PROJECT_STATUS.md`. Boundaries: no matching-engine/auth/OTP/email/assignment changes, no migration, no draw/redraw/join/reveal/wishlist/dashboard work; live PostgreSQL integration and browser E2E remain unverified.
  - [x] **Phase 5C M4 — Atomic Wizard Completion** (2026-12-22):
    - Added authenticated, same-origin `POST /api/groups/complete` backed by `src/lib/groups/completion-{types,service,drizzle-store,api,route-runtime}.ts` and the thin App Router route `src/app/api/groups/complete/route.ts`; extracted the shared streaming 1 MiB JSON reader to `src/lib/http/read-bounded-json.ts` and reused it in M3 exclusions API without behavior changes. Existing metadata-only `POST /api/groups` keeps its contract/shape.
    - Enforced a strict completion schema: required real `eventDate`, required budget, non-empty trimmed invitation message (≤2,048), valid type/occasion/excludeMode/exclusionDirection, 3–500 named participants counting the organiser once, exactly one organiser, unique local `clientId`s, case-insensitive unique trimmed names, boolean flags, strict rejection of unknown fields, rejection of any organiser `email` field, max 5,000 rules, active-participant-only exclusions, draw minimum 3 active drawers, exclusions minimum 4 active drawers, `wishlist_only` requiring `none` with no exclusions, and `none` requiring empty exclusions. Bodies are capped at 1 MiB; all responses use `Cache-Control: private, no-store`; malformed/oversized/invalid/auth/origin failures and generic 500s use standard conventions without leaking DB/token/email details.
    - Completion service runs pure `checkFeasibility()` before token generation or writes and returns the direct M3-style `422 { feasible: false, reason, code?, bottleneck? }` for infeasible draws with no writes or token generation; `generateAssignments()` is never called and `src/lib/matching/**` is unchanged. For feasible requests it derives organiser identity/email solely from the session, rejects client organiser email, generates server participant UUIDs and `clientId → UUID` mapping, issues a unique invite token per participant including the organiser via `createInviteToken()`/`hashInviteToken()` using validated `NEXT_PUBLIC_APP_URL`, maps exclusions via `expandExclusionRules()`, and persists hashes only.
    - Drizzle completion store executes one transaction: insert group (`status: 'open'`, session organiser ID, metadata, final `excludeMode`), insert organiser, insert remaining participants, and chunk-insert expanded manual exclusions (`source = 'manual'`). Success `201` returns safe group projection, participant projections with `clientId` and participant `id`, `participantCount`, and one-time `inviteUrl` values only; it omits `organiserUserId`, emails, `userId`, token hashes, assignments, and DB internals. No emails or invitations are sent; lost-response recovery is token rotation.
    - Wizard integration: `src/lib/wizard/api.ts` builds the strict completion payload from the normalized draft (named participants only, local IDs, flags, organiser marker, canonical exclusions/mode/direction; no DB IDs/user IDs/emails for organiser/OTP/status/token/assignment fields) and calls `POST /api/groups/complete` after OTP verification. `wizard-shell.tsx` stores completion in React memory, enters terminal completed state, calls `clearWizardDraft()`, stops autosave, disables navigation/resubmission via guards, preserves draft on validation/infeasible/network failures, preserves existing 401 OTP re-verification behavior, and explains possible server completion after ambiguous network/server/malformed failures without auto-retry. One-time invite URLs are never persisted to sessionStorage or history. `step-confirm.tsx` shows completion summary, participant count, and invite URLs.
    - Tests: added `tests/unit/completion-api.test.ts` (atomic persistence contract, token hashing/uniqueness/verification, invite URL origin, response privacy, strict schema/validation rules, organiser-email rejection, 1 MiB chunked stream cap, auth/CSRF, feasibility 422 with no token/writes, app-origin/secret guards, generic 500, assignment-solver isolation) and `tests/unit/completion-store.test.ts` (single transaction, insert order, chunked exclusion inserts, source manual, returned records, error propagation/no commits in fake). Extended `tests/unit/wizard-flow.test.ts` for normalized completion payload privacy, one-time invite URL parsing, direct 422 mapping, validation/auth/server/network/malformed failures, and no automatic retry. All M4 tests use handler/service/store fakes and fake Drizzle transaction stubs; live PostgreSQL rollback/uniqueness/concurrency and browser E2E remain unverified.
    - Verified: `npm run typecheck` ✅, `npm run lint` ✅ (0 errors, 0 warnings), `npm run test` ✅ (208/208 across 18 files), `npm run build` ✅, Prettier check on touched files ✅, `git diff --check` ✅.
    - Documentation updated: `docs/api-groups.md`, `docs/architecture.md`, `PROJECT_STATUS.md`. Boundaries: no schema/migration changes, no auth/OTP/session changes, no matching-engine/assignment-generation changes, no email delivery, no draw/redraw, no open join links, no private reveal/wishlists/reservations, no broader dashboard/group console. Request-level idempotency is deferred; ambiguous completion failures are not auto-retried and may have succeeded server-side.
- [ ] Phase 5D: Private assignment reveal, wish lists, anonymous gift reservations.
- [ ] Phase 5E: Security/accessibility QA & Vercel/Neon deployment.

### Current Verification Boundaries

- Phase 5B and 5B.1 verification was local typecheck, lint, Vitest unit tests, production build, Prettier checks on touched files, and `git diff --check`. Drizzle migration generation was verified during Phase 5A.
- Phase 5B frontend wizard behavior is verified by pure validation/model/persistence tests and mocked `fetch`/storage integration tests; no browser E2E, accessibility tooling, or responsive visual QA has been run yet.
- No production database was accessed, no migration was applied, and no real email provider was contacted. OTP request/verify and group save tests use mocked fetches only; no real codes or emails were generated or sent.
- Production deployments must set `TRUSTED_PROXY_HOPS` to the actual trusted chain length only when the edge proxy sanitizes/appends `X-Forwarded-For`; otherwise IP-based OTP throttles remain unavailable by design.
- The six reports under `research/` and `docs/architecture.md` remain preserved; this status file records implementation progress separately from the completed research.
- Phase 5B group API behavior is currently verified with unit-level handler/store fakes only. Apply migrations manually to a configured test database and add/run live PostgreSQL integration tests before deployment; E2E is also pending.
- Phase 5B.1 wizard navigation/state behavior and Phase 5B step forms are covered by unit/integration tests plus the production build; browser E2E and live PostgreSQL integration remain pending.
- The wizard confirmation step now calls `POST /api/groups/complete` after successful OTP verification, persisting required metadata, named participants, organiser identity from the session, and canonical exclusions in one transaction, and returning one-time invitation URLs held only in React memory. The existing metadata-only `POST /api/groups` remains available and unchanged. Invitation email delivery, post-verification dashboard operations, draw/redraw, open join links, and reveal/wishlist flows remain future work. The local draft is cleared on successful completion; ambiguous network/server/malformed completion failures preserve the draft and warn about possible server-side completion without auto-retry.
- Phase 5C M1 verification is local typecheck/lint/unit-test/build/documentation verification only. No API routes, migrations, database schema, auth/OTP implementation, or matching-engine files were changed; existing proposed-endpoint boundaries remain unchanged. Live PostgreSQL integration and browser E2E remain pending.
- Phase 5C M2 verification is local typecheck/lint/unit-test/build/documentation verification using handler/store fakes, plus a fake transaction wrapper whose first read throws. No PostgreSQL query was executed: actual transaction rollback after a partial write, group-row lock/concurrency behavior, and schema constraints remain unverified; migrations remain unapplied here, and browser E2E/email delivery remain pending. No new routes outside the participant module were added.
- Phase 5C M3 verification is local typecheck/lint/unit-test/build/documentation verification using in-memory handler stores, fake rate-limit stores, and fake Drizzle transaction/query builders. Fake transaction tests verify transaction entry, requested `FOR UPDATE` lock, statement order/conditions, chunking, compatibility cleanup statements, and error propagation only. They do not prove live PostgreSQL rollback after partial writes, real row-lock contention/concurrency, applied schema constraints, or persisted rate-limit windows; migrations remain unapplied and browser E2E remains pending. The wizard does not call the public validation endpoint; M4 completion performs the feasibility pre-check server-side.
- Phase 5C M4 verification is local typecheck/lint/unit-test/build/documentation verification using an in-memory completion store, fake Drizzle transaction/query stubs, schema validation, token hashing/verification, and a mocked matching module. These tests verify contract behavior, feasibility-before-token/write ordering, transaction-call orchestration, chunking, response privacy, and error propagation only. They do not prove live PostgreSQL atomicity/rollback, uniqueness constraints under concurrency, or real browser E2E behavior; migrations remain unapplied. M4 has no durable request-level idempotency key, so the client never auto-retries ambiguous failures and duplicate groups remain possible after an explicit retry following a lost/ambiguous response.

## Key Evidence Files

- **Reports (6)**: `research/01-*.md` through `research/06-*.md`.
- **Screenshots (33)**: `research/screenshots/desktop-*.png` (22), `research/screenshots/mobile-*.png` (11).
- **Data & Static Extracts**: `research/modelconfig_*.{json,txt}`, `research/bundle_scan_summary.json`, `research/api_scan.{json,txt}`, `research/exclusions_continue_log.json`, `research/checkexcludes_meta.json`, `research/page_*.{json,txt}`, `research/more_configs.txt`, `research/static_bundle_index.txt`, `research/static_core_details*.txt`, `research/assets_retrieve.json`, `research/loaded_assets.json`.
- **Helper scripts**: `research/tools/*.mjs`, `research/tools/actions/*.js`.

## Key REA Evidence IDs

- `ev_179659ea...` initial `list_browser_targets`
- `ev_320ad0c9...` homepage `inspect_web_page`
- `ev_0e165791...` `capture_browser_scenario` goto `/secret-santa-generator`
- `ev_5ac05102...` `inspect_web_page` `/secret-santa-generator`
- `ev_ac6b5ed6...` recovery check `list_browser_targets`

## Auth / Safety Boundaries

- Stopped legitimately at Step 9 (`/secret-santa-generator`) 5-digit email OTP gate.
- Post-OTP flows (`/lottery/add/finished`, `/account/my-groups`, `/friend/my-friends`, draw execution/reveal, invitation delivery) remain **UNKNOWN** (not bypassed).
- All embedded Gift Finder Azure Function `?code=...` keys and OAuth client IDs are redacted as `<REDACTED>` in all reports (original raw captures preserved untouched).
