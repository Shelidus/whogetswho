# 02 — User Flows & UX

## Route Map (VERIFIED)
From `research/bundle_scan_summary.json`, `research/page_configs_summary.txt`, and `research/more_configs.txt`:

| Route | HTTP | Purpose | Auth Gate |
|---|---|---|---|
| `/` | 200 | Marketing homepage & entry CTAs | Public |
| `/new-celebration` | 200 | Branch picker: Secret Santa draw vs. wish-list-only group | Public |
| `/secret-santa-generator` | 200 | 9-step Secret Santa setup wizard | Public through Step 8; OTP at Step 9 |
| `/make-wish-lists` | 200 | Wish-list-only celebration wizard (skips draw) | Public entry |
| `/my-wish-lists/create` | 200 | Standalone wish-list creation (`?step=naming` → `details` → finished) | Public entry |
| `/gift-finder` | 200 | Product catalog, filters, AI gift search, affiliate links | Public browse; login modal to save wishlist |
| `/faq` | 200 | Help center, AI Q&A input, 8 topic categories | Public |
| `/retrieve` | 200 | Access existing celebrations via email OTP or OAuth | OTP / OAuth |
| `/retrieve-last-year` | 200 | Reuse prior-year celebration with auto-exclusions | OTP / OAuth |
| `/my-wish-lists` | 200 | Manage personal wish lists | OTP / OAuth |
| `/account/sign-in` | 200 | Sign in / create account | OTP / OAuth / password |
| `/account/my-groups` | 302 | Redirects to `/account/sign-in` | Protected |
| `/friend/my-friends` | 302 | Redirects to `/account/sign-in?redirectTo=%2Ffriend%2Fmy-friends` | Protected |
| `/how-to-draw-names`, `/secret-santa`, `/secret-santa-organiser`, `/online-secret-santa`, `/holiday-calendar`, `/press`, `/privacy-and-terms-of-service` | 200 | Static SEO / informational pages | Public |
| `/account/create`, `/group`, `/my-friends` | 404 | Not valid routes | — |

## Core Flow A — Secret Santa Generator (`/secret-santa-generator`)
Step indices verified directly in `CiGTu-1u_K3DHOOC.js` (`data()`):

| Step | Index | Purpose | Validation / UI Notes | Classification |
|---|---|---|---|---|
| Organiser Name | 0 | "What's your name?" + checkbox "Include me (the organiser) in the draw" | `participatesInDraw` toggle; optional reuse-last-year prompt | **VERIFIED** (code + `modelconfig_summary.txt` + screenshots exist) |
| Participants | 1 | "Who are you drawing names with?" (min 3, max 500, adds slots in intervals of 3; bulk import text supported) | Shows organiser row + participant slots; optional email later | **VERIFIED** (code + `modelconfig_detail.json` + webtexts) |
| Exclusions | 2 | "Want to exclude certain draws?" — toggle `Do not set exclusions` / `Set exclusions`, per-member dropdown "Select names to exclude" | Directly observed in `desktop-exclusions-edit.png` and `exclusions_continue_log.json` | **VERIFIED** |
| Event / Occasion | 3 | "What are you celebrating?" — 11 preset events (Secret Santa, Christmas, New Year's Eve, Diwali, etc.) or "Other", plus celebration name | Directly logged in `exclusions_continue_log.json` (`step=4` transition text) | **VERIFIED** |
| Event Date | 4 | Exchange date picker (preset suggested dates per event) | Uses datepicker module (`IUp6d-kdjmXjbN57.js` / `AlGAyCvbS4qxTQZP2.js`) | **INFERRED** (step index & `selectedEvents.ed` verified; picker screenshot not re-opened) |
| Budget | 5 | Gift budget selector (19 INR tiers from ₹250 to ₹50,000, stored in paise) | Preset suggestions per event (`selectedEvents.eb`) | **VERIFIED** (code + `modelconfig_detail.json`) |
| Message | 6 | Invitation message for group (max 2,048 chars; default: "You've been invited to make a wish list and draw a name for {0}!") | Checked via `/lottery/checkmessage` | **VERIFIED** (code + `exclusions_continue_log.json`) |
| Organiser Email | 7 | "What's your email?" ("We'll send you an email to confirm your celebration.") | Observed in `desktop-step8.png`; client validates empty/length/`@`/local-part | **VERIFIED** |
| Email OTP Gate | 8 | "Check your email to confirm" — 5-digit numeric input, auto-submits on 5 digits or valid paste, resend cooldown timer, "change email" link | Observed in `desktop-step9.png` (`rea.test@example.com`). **Stopped here.** | **VERIFIED** |

## Core Flow B — Wish-List-Only Group (`/make-wish-lists`)
- **VERIFIED** (`page_make_wish_lists.json`, `page_make_wish_lists_step.json`, `more_configs.txt`): Entry text *"Skip the draw: Just need everyone to share their wish lists for your gift exchange? Tick off gifts you're buying for others. Decide later if you want to draw names."*
- **VERIFIED**: Reuses wizard pattern (`?step=3` asks "What are you sharing wish lists for?" with preset occasions). `lotteryType.WishlistGroup = 11`.
- **INFERRED**: Shares most step components with `/secret-santa-generator`, omitting draw-specific steps (screenshots `desktop-make-wish-lists-step3.png`, `desktop-make-wish-lists-step7.png` exist).

## Core Flow C — Standalone Wish List (`/my-wish-lists/create`)
- **VERIFIED** (`page_wishlist_create.json`, `DTymlrVmCopyoWGT.js`, `page_configs_selected.txt`):
  1. `?step=naming`: "What is this wish list called?" (default `"My wish list"`), checked via `/EventWishlist/CheckWishlistName`.
  2. `?step=details`: gender (`Female=2`, `Male=1`, `None of the above=0`) + age (`ageList`, 108 options).
  3. Submit via `/EventWishlist/AddWishlist` → redirects to `continuationUrl` (`finished` step).

## Core Flow D — Retrieve / Sign-In (`/retrieve`, `/retrieve-last-year`, `/my-wish-lists`, `/account/sign-in`)
- **VERIFIED** (`page_configs_selected.txt`, `page_retrieve.json`): Unified auth shell supporting email OTP ("code valid for 15 minutes"), password fallback (`/Account/CheckLogin`), and external OAuth (`Google`, `Facebook`, plus `Apple` handler present in `B7_-wjjbsY_iWfOm.js`).
- **VERIFIED**: Different `continuationUrl` per entry route: `/account/my-groups` (`/retrieve`), `/retrieve-last-year`, `/my-wish-lists`.

## Core Flow E — Gift Finder (`/gift-finder`)
- **VERIFIED** (`desktop-gift-finder.png`, `page_gift_finder.json`):
  - Search bar (`Search in Gift Finder`), filter chips (`Filter`, `Gender`, `Age`, `Price`, `Category`).
  - Affiliate disclosure banner above 4-column product grid.
  - Product cards show `Trending` badge, INR price (`₹ 499*`, `₹ 1,000*`), short metadata, wishlist/like count (heart icon), and CTA button (`>`).
  - Unauthenticated "add to wish list" triggers login popup (`accountLogin.*` routes).

## Core Flow F — FAQ & AI Helpdesk (`/faq`)
- **VERIFIED** (`desktop-faq.png`, `page_faq.json`):
  - Prominent AI search box: *"How can we help? / Ask your question here…"* (backed by `POST /api/helpdesk/question` + thumbs feedback `POST /api/helpdesk/feedback`).
  - Top 5 featured accordions: viewing all drawn names, changing exclusions, missing email, redrawing names, and visibility of draws.
  - 8 subject categories: `My account`, `Email`, `My celebration`, `Exclusions`, `Wish lists`, `Drawing names`, `My drawn name`, `Invitations`.

## Post-OTP & Authenticated Flows (UNKNOWN)
- Celebration management dashboard, participant invite delivery (Email/WhatsApp/Messenger/SMS/Openlink), live draw trigger, reveal animation, gift reservation/tick-off UX, anonymous Q&A messaging, and previous-draw reuse UI are **UNKNOWN** (not bypassed).

## Screenshot Inventory (33 Files in `research/screenshots/`)
- **Desktop + mobile pairs (22)**: `generator`, `step2`–`step9`, `exclusions`, `exclusions-edit`.
- **Desktop-only (11)**: `exclusions-dropdown`, `exclusions-dropdown2`, `new-celebration`, `make-wish-lists`, `make-wish-lists-step3`, `make-wish-lists-step7`, `retrieve`, `sign-in`, `wishlist-create`, `gift-finder` *(new)*, `faq` *(new)*.
