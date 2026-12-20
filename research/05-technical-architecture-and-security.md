# 05 — Technical Architecture & Security Observations

## Frontend Architecture (VERIFIED)
- **Rendering model**: Server-rendered HTML shells with inline JSON hydration (`var modelConfig = JSON.parse('...')`) mounting Vue 3 ESM island bundles.
- **Build & CDN**: Vite-bundled ESM chunks with content hashes hosted on `https://staticap-cdn.drawnames.com/dist/assets/` (plus legacy `dn-carousel.min.js` under `/Scripts/`).
- **HTTP client**: Vue prototype `$http` wrapper (Axios-style `.post(url, data, { timeout: 0 })`).
- **Draft state**: `sessionStorage["lottery"]` caches wizard state across reloads within a tab; cleared on submission or context mismatch.
- **Localization**: Inline `webtexts` dictionary keyed by numeric IDs (supports English and Hindi switcher seen in `desktop-step8.png`).
- **Feature flags**: Observed in `modelConfig`, e.g. `inviteLater: false`, `isFeatureAllowExcludingOrganizerEnabled: true`, `giftRecommendationsEnabled: true`.

## Key JS Module Map (VERIFIED — `research/static_bundle_index.txt`)
| Module | Size | Responsibility |
|---|---|---|
| `BYBO1YwNnkzMKuFr2.js` | 158.6 KB | Vue 3 runtime |
| `CyxK5nxuKInhP2V_.js` | 177.7 KB | Gift Finder search, filters, wishlist add/create, affiliate tracking |
| `IUp6d-kdjmXjbN57.js` | 48.2 KB | Date picker library |
| `CiGTu-1u_K3DHOOC.js` | 23.8 KB | Secret Santa Generator wizard state machine |
| `BkR68O7WxMChD-Gg.js` | 20.8 KB | Organiser & participants step + bulk import |
| `DM43VpOApxJWv_kG2.js` | 19.3 KB | Gift details, variants, profile, banners, AI gift recommendations |
| `BtW3mHVAE-hlCWpR.js` | 10.3 KB | Reusable 5-digit OTP request/verify/resend component |
| `lnEmP7gCvQLYV4Qy2.js` | 10.1 KB | FAQ & AI Helpdesk (`/api/helpdesk/*`) |
| `DTymlrVmCopyoWGT.js` | 10.1 KB | Wish-list creation wizard |
| `DXsTKkKRubFpfE-I.js` | 9.9 KB | Profile interests selector |
| `BXBSirk2r-EFDIz0.js` | 8.5 KB | Account login, password check, OTP orchestration |
| `BrEv17JHVUz_J_c22.js` | 8.4 KB | Event / celebration name / details validation |
| `raZ-YicAXfz6WUfm2.js` | 6.3 KB | Exclusion selector dropdown helper |
| `DCk7OJJeOzbAkkDC.js` | 6.1 KB | Email/password fields with caps-lock check |
| `Cw9P5RFMm07qPOf_2.js` | 5.1 KB | Shared utils (`isValidEmail`, `PageviewDetails`, `format`, `encodeHtml`) |
| `B7_-wjjbsY_iWfOm.js` | 4.9 KB | External OAuth token relay (`google`, `facebook`, `apple`) |
| `BcxCyUDuX0J5avKF2.js` | 4.8 KB | Exclusions step container |
| `BDU2WKMsN1jWmEWL2.js` | 4.4 KB | Date / budget / message step |

## Backend Topology (INFERRED)
- **INFERRED**: Core monolith is likely ASP.NET Core / ASP.NET MVC (clues: PascalCase routes like `/Lottery/AddEvent`, `/Account/CheckLogin`, `/EventWishlist/AddWishlist`, hidden `TransactionId`/`TransactionTimecode` fields, `publicOrganiserId`/`publicTimecode` URL tokens, `Redirect/ToExternal/?uri=`, and `modelConfig` inline SSR hydration). Exact server framework/runtime version is **UNKNOWN**.
- **VERIFIED**: Gift Finder search, details, merchants, categories, keywords, wishlist-gift details, and AI recommendations are offloaded to **Azure Functions** (`gf-*.drawnames.in` and `dningiftrecommendationsfa.azurewebsites.net`).
- **VERIFIED**: Media caching uses `cacheeu-cdn.drawnames.com` fronting Azure Blob Storage (`wcmseu.blob.core.windows.net`).

## Authentication & Session Security Observations (VERIFIED)
- **Passwordless-first OTP**: Primary flow uses 5-digit email OTP valid for 15 minutes with resend cooldown and `429` rate limiting on both creation (`200715`) and verification (`200714`), plus `409` idempotent active-cooldown handling.
- **Account discovery check**: `POST /api/account/check-profile` queries whether a `publicProfileId` has a password set.
- **OAuth federation**: Public configs expose Google & Facebook client IDs (redacted here as `<REDACTED>`); JS also wires Apple ID (`id_token`).
- **CSRF**: No `__RequestVerificationToken` field was found inside `CiGTu-1u_K3DHOOC.js`. Whether SameSite cookies or custom headers enforce CSRF on `/lottery/*` and `/api/*` is **UNKNOWN**.
- **Protected routes**: `/account/my-groups` and `/friend/my-friends` correctly enforce server-side `302` redirects to `/account/sign-in` when unauthenticated.
- **CSP nonce awareness**: Vite preload helper (`DgeiasRDlXTql1KS2.js`) reads `meta[property=csp-nonce]` for dynamically loaded assets.

## Third-Party Integrations & Privacy Observations (VERIFIED)
- **Analytics / Ads**: Runtime network log (`exclusions_continue_log.json`) shows Google Tag Manager (`gtm_push`), DoubleClick (`ad.doubleclick.net`), Google CCM (`google.com/ccm/collect`), and Pinterest tag (`ct.pinterest.com`).
- **Notable observation (VERIFIED)**: Pinterest pixel request query parameters on `step=4` included hashed email/first-name fields (`aem_fn`, `aem`, `aem_source: {"fn":"scrape","em":"ls"}`) while in the unauthenticated wizard — worth avoiding in a clean-room privacy-first clone unless explicit consent is captured.
- **Embedded Azure Function keys (redacted)**: Public `/gift-finder` HTML embeds function-level `?code=<REDACTED>` query parameters for client-side POSTs. **Clean-room recommendation**: proxy Gift Finder and AI recommendation calls through your own backend with server-side secrets and rate limiting instead of embedding keys in HTML.

## Redaction Log
- All 7 Azure Function `?code=...` keys in `page_configs.json` / `page_configs_summary.txt` / `more_configs.txt` were **excluded/redacted** from all six markdown reports.
- Google and Facebook OAuth client IDs were **redacted** (`<REDACTED>`) in reports (existing raw capture files preserved untouched per user instruction).
