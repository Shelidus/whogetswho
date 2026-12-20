# 06 — Clean-Room MVP Blueprint & Residual Unknowns

> All architecture choices below are **independent clean-room design proposals** inspired by verified functional requirements—not copies of Drawnames proprietary code, branding, assets, or hidden server logic.

## 1. MVP vs. Phase 2 Feature Matrix

| Tier | Feature | Basis |
|---|---|---|
| **MVP** | 9-step Secret Santa wizard (organiser name + participate toggle, 3–500 participants, exclusions, occasion + name, date, budget in minor units, message ≤2,048 chars, organiser email, OTP verify) | **VERIFIED** core flow |
| **MVP** | Passwordless email OTP (6-digit recommended, TTL 10–15 min, strict rate limit, hashed at rest) + magic-link fallback | **VERIFIED** UX pattern, hardened |
| **MVP** | Server-side constrained derangement draw engine with feasibility check before saving exclusions | **VERIFIED** constraint (`minGroupSize=3`, `numMinExcludesMembers=4`) |
| **MVP** | Shareable signed invitation links (open link + per-participant secret token) & email invites | **VERIFIED** enum (`Email`, `Openlink`) |
| **MVP** | Organiser dashboard (add/remove/edit participants, edit exclusions before draw, trigger/redraw, view status without leaking secret matches unless explicitly permitted) | **INFERRED** from FAQ subjects & route map |
| **MVP** | Basic participant wish list (add text/URL items, mark/reserve gift anonymously for giver) | **VERIFIED** `/make-wish-lists` copy |
| **Phase 2** | Wish-list-only groups (skip draw, reserve gifts) | **VERIFIED** (`/make-wish-lists`) |
| **Phase 2** | Reuse previous-year celebration with auto-applied previous-draw exclusions | **VERIFIED** (`/retrieve-last-year`) |
| **Phase 2** | WhatsApp / Messenger / SMS invitation formatting + share helpers | **VERIFIED** enum (`invitationType`) |
| **Phase 2** | Bulk CSV/paste participant import (`name, email`) | **VERIFIED** webtexts `400602–400606` |
| **Phase 2** | Gift catalog / affiliate search + AI gift recommendations (server-proxied!) | **VERIFIED** (`/gift-finder`) |
| **Phase 2** | Help center + rate-limited AI FAQ endpoint with feedback | **VERIFIED** (`/faq`) |

## 2. Clean-Room Data Model Proposal
- **`users`**: `id`, `email` (unique, normalized), `display_name`, `created_at`
- **`otp_challenges`**: `id`, `email`, `code_hash`, `expires_at`, `attempts`, `consumed_at`, `purpose`
- **`celebrations`**: `id`, `organiser_user_id`, `type` (`draw` | `wishlist_group`), `title`, `occasion`, `event_date`, `budget_minor`, `currency`, `message`, `exclude_mode` (`none` | `manual` | `previous_draw`), `status` (`draft` | `open` | `drawn` | `archived`), `parent_celebration_id`
- **`participants`**: `id`, `celebration_id`, `user_id` (nullable), `name`, `email` (nullable), `participates_in_draw`, `is_organiser`, `invite_token_hash`, `invite_status`
- **`exclusions`**: `id`, `celebration_id`, `giver_id`, `excluded_receiver_id`, `source` (`manual` | `previous_draw`)
- **`draws`**: `id`, `celebration_id`, `giver_id`, `receiver_id`, `created_at` (unique `(celebration_id, giver_id)` and `(celebration_id, receiver_id)`, check `giver_id <> receiver_id`)
- **`wishlists`** / **`wishlist_items`** / **`gift_reservations`**: owner participant, item title/url/price/notes, anonymous `reserved_by_participant_id`

## 3. Clean-Room Draw Algorithm Guidance
- **Model**: Directed graph where an edge `(u → v)` exists iff `u ≠ v`, both `u, v ∈ drawMembers`, and `(u, v) ∉ exclusions`.
- **Feasibility check (at exclusion edit time)**: Verify a perfect matching exists in the corresponding bipartite graph (Hopcroft–Karp or Kuhn's algorithm) so impossible exclusion configs fail immediately before the draw.
- **Sampling**: Randomized backtracking / randomized max-matching with shuffle, or rejection sampling on small unconstrained groups; fall back to exact solver when dense.
- **Note**: Drawnames' actual server-side algorithm is **UNKNOWN**.

## 4. Security Improvements Over Observed Baseline
- Store OTP codes hashed (HMAC/Argon2), invalidate on first use or max attempts, enforce IP + email rate limits (return generic `429` without leaking whether an email has an existing account).
- Do **not** embed external API keys (`?code=...`) in client HTML — proxy search/AI calls through backend endpoints.
- Enforce CSRF protection (`SameSite=Lax/Strict` + anti-CSRF token or Origin check) on all mutating endpoints.
- Do **not** scrape/hash PII (names/emails) into third-party ad pixels during unauthenticated wizards.
- Persist wizard drafts securely in `sessionStorage` with explicit clearing on completion/logout.

## 5. Residual Unknowns Ledger (UNKNOWN)
| ID | Unknown Item | Why Unknown | Impact on Clean-Room Build |
|---|---|---|---|
| U-01 | Exact response & redirect UX of `/lottery/add/finished` and post-OTP wizard completion | Stopped at Step 9 OTP gate | Low — design clean confirmation screen |
| U-02 | Organiser dashboard (`/account/my-groups`) layout, actions, redraw rules, late-joiner handling | Auth-gated (`302 /account/sign-in`) | Medium — design from FAQ subjects (`My celebration`, `Drawing names`, `Exclusions`, `Invitations`) |
| U-03 | Participant draw reveal UI, anonymous Q&A messaging, and gift tick-off flow | Requires valid participant invite token | Medium — standard MVP reveal + reservation UX |
| U-04 | Exact invitation delivery templates & WhatsApp/Messenger/SMS deep links | Post-OTP / server-side | Low — implement clean email + copyable invite/WhatsApp share link |
| U-05 | Server-side draw algorithm, tie-breaking, and cycle/symmetry preferences | Server-side only | Low — bipartite matching solver guarantees correctness |
| U-06 | Complete `excludeType` & `multipleDraws` enum tables beyond `1` | Only value `1` observed in runtime | Low — clean-room enums are simpler |
| U-07 | Exact server-side validation for duplicate names, group-name blocklists, and OTP `429` thresholds | Server-side only | Low — define clear own rules |
| U-08 | Exact CSRF / cookie enforcement & `CheckCredentials` payload schema | Not executed / not in generator bundle | Low — implement standard secure session middleware |
| U-09 | Mobile layouts of secondary pages (`/gift-finder`, `/faq`, `/retrieve`, `/make-wish-lists`) | Desktop-only screenshots captured | Low — responsive mobile-first design |
| U-10 | `/friend/my-friends` social graph feature | Auth-gated (`302 /account/sign-in`) | Very low — out of MVP scope |

## 6. Readiness Check
Investigation phase is **complete** within the public/unauthenticated boundary with all findings documented and redacted. No application code has been written yet. Ready for Phase 4 (clean-room architecture & implementation) upon approval.
