# 01 — Executive Summary & Scope

## Goal
Investigate **Drawnames India** (`https://www.drawnames.in/`) to produce evidence-backed functional and technical documentation for building an independent, clean-room full-stack Secret Santa platform with equivalent core functionality.

## Scope & Constraints
- **Investigation only**: no application code written.
- **Safety & compliance**: no private accounts accessed, no real invitations sent, no OTP/authentication bypass, no copying of proprietary assets/code/branding.
- **Redaction**: embedded Azure Function `?code=` keys and OAuth client IDs observed in public page configs are redacted as `<REDACTED>` across all reports.
- **Classification standard**:
  - **VERIFIED**: directly observed in runtime capture, network log, screenshot, inline config, or cached JS bundle.
  - **INFERRED**: deduced from module structure, filenames, or cross-referenced metadata (not directly executed/rendered in this session).
  - **UNKNOWN**: behind OTP/authentication gates, server-side only, or not captured.

## Environment & Method
- **VERIFIED**: REA MCP server `6.7.0` (`rea-agents 6.7.0`, 207 tools) connected to local headless Chrome `155.0.8059.85` at `http://127.0.0.1:9222` (recovery check: `ev_ac6b5ed6...`).
- **VERIFIED**: Combined passive/runtime capture (33 screenshots total: 31 recovered + `/gift-finder` and `/faq`), inline `modelConfig` extraction across public routes, runtime exclusions network log, and targeted static analysis of 35 cached Vite ESM JS bundles (`dn-assets`, ~462 KB core set).
- **VERIFIED**: Investigation stopped legitimately at the Step 9 (`/secret-santa-generator`) 5-digit email OTP verification gate using dummy address `rea.test@example.com`.

## Headline Findings
- **VERIFIED — Architecture**: Server-rendered shell pages hydrating Vue 3 ESM islands (Vite-hashed assets on `staticap-cdn.drawnames.com`) via inline `var modelConfig = JSON.parse(...)`.
- **VERIFIED — Core Generator**: 9-step wizard (`stepYourName` 0 → `stepOtpCode` 8) supporting 3–500 participants, optional organiser participation (`participatesInDraw`), custom exclusions, 11 preset events, INR budgets in paise (₹250–₹50,000), group message (max 2,048 chars), `sessionStorage` draft persistence, and email OTP confirmation.
- **VERIFIED — Secondary Public Features**: Wish-list-only celebrations (`/make-wish-lists`), standalone wish-list creation (`/my-wish-lists/create`), OTP-gated retrieval/sign-in (`/retrieve`, `/retrieve-last-year`, `/my-wish-lists`, `/account/sign-in`), affiliate Gift Finder (`/gift-finder`) with AI recommendations, and FAQ with AI Helpdesk (`/faq`).
- **UNKNOWN — Post-OTP / Backend**: Celebration dashboard (`/account/my-groups`), draw execution/matching algorithm, participant invitation delivery internals (Email/WhatsApp/Messenger/TextMessage/Openlink), and secret-reveal views.

## Report Index
1. [01-executive-summary-and-scope.md](01-executive-summary-and-scope.md) — Executive summary, methodology, redaction, index.
2. [02-user-flows-and-ux.md](02-user-flows-and-ux.md) — Route map, wizard flows, UX notes, screenshot inventory.
3. [03-domain-model-and-business-rules.md](03-domain-model-and-business-rules.md) — Entities, enums, budgets, events, validation rules & error texts.
4. [04-api-contracts-and-state-machine.md](04-api-contracts-and-state-machine.md) — Redacted endpoint catalog, payload schemas, HTTP errors, wizard state machine.
5. [05-technical-architecture-and-security.md](05-technical-architecture-and-security.md) — Stack, module graph, auth/OTP lifecycle, third-party services, security observations.
6. [06-mvp-blueprint-and-unknowns.md](06-mvp-blueprint-and-unknowns.md) — Clean-room MVP architecture & residual unknowns ledger.

## Key Evidence Artifacts
- **REA evidence IDs**: `ev_179659ea...` (initial target list), `ev_320ad0c9...` (homepage), `ev_0e165791...` (generator navigation), `ev_5ac05102...` (generator inspect), `ev_ac6b5ed6...` (recovery target list).
- **Primary workspace files**: `research/modelconfig_detail.json`, `research/bundle_scan_summary.json`, `research/api_scan.txt`, `research/exclusions_continue_log.json`, `research/checkexcludes_meta.json`, `research/page_configs_summary.txt`, `research/page_configs_selected.txt`, `research/more_configs.txt`, `research/static_bundle_index.txt`, `research/static_core_details.txt`, `research/static_core_details2.txt`, `research/page_faq.json`, `research/page_gift_finder.json`, `research/screenshots/*.png` (33 files).
