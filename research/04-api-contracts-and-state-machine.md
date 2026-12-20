# 04 — API Contracts & State Machine

> **Redaction notice**: Embedded Azure Function `?code=...` keys discovered in public `/gift-finder` inline configs are redacted below as `?code=<REDACTED>`.

## 1. Secret Santa Generator Endpoints (VERIFIED — `CiGTu-1u_K3DHOOC.js`, `exclusions_continue_log.json`)
All validation calls are `POST` with `{ timeout: 0 }` and accept the full `lottery` draft object. When editing/resuming an existing celebration (`lottery.id && lottery.timecode`), `/{id}/{timecode}` is appended to `/lottery/check*`.

| Endpoint | Method | Trigger | Observed / Static Response & Notes |
|---|---|---|---|
| `/lottery/checkorganiser` | POST | Step 0 validation (skipped directly to Step 1 in current branch unless editing) | Returns `{ lottery, possibleExcludes }` |
| `/lottery/checknames` | POST | Step 1 → Step 2 | Validates members; returns `{ lottery, possibleExcludes }`; redirects to `stepExclusions` if `errorExcludes` |
| `/lottery/checkexcludes` | POST | Step 2 → Step 3 | **Runtime verified `200 OK`**: validates exclusions graph; uses `timestamp` echo to discard stale responses |
| `/lottery/checkgroupname` | POST | Step 3 → Step 4 | Validates `groupName`; jumps back to `stepEvent` if `errorGroupName` |
| `/lottery/checkmessage` | POST | Step 6 → Step 7 | Validates `message` (max 2,048 chars); jumps back to `stepMessage` if `errorMessage` |
| `/lottery/checkdetails` | POST | Step 7 / final submit | Attaches hidden DOM inputs `TransactionId` & `TransactionTimecode`! On success sets `lotteryCreated=true`, clears `sessionStorage["lottery"]`, reads `publicProfileId` / `publicOrganiserId` / `publicTimecode` / `continuationUrl` |
| `/lottery/confirmcelebrationreusemessageviewed` | POST | Banner dismissal | Empty body, `timeout: 5000`, errors ignored |
| `/Lottery/Add`, `/Lottery/AddNames`, `/Lottery/AddExcludes`, `/Lottery/AddEvent`, `/Lottery/AddEventDate`, `/Lottery/AddBudget`, `/Lottery/AddMessage`, `/Lottery/AddDetails`, `/Lottery/AddOtpCode` | POST | Step-level analytics / funnel logging | **Runtime verified `POST /Lottery/AddEvent` → `204 No Content`**; sends full `this.lottery` JSON body |

## 2. Authentication & OTP Endpoints (VERIFIED — `BtW3mHVAE-hlCWpR.js`, `BXBSirk2r-EFDIz0.js`, `B7_-wjjbsY_iWfOm.js`, `page_configs_selected.txt`)

| Endpoint | Method | Request Payload | Response / Error Handling |
|---|---|---|---|
| `/api/account/otp/create/email/` | POST | `{ email, memberId }` | `200`: `{ secondsRemaining, publicProfileId }`. `409`: starts cooldown timer without error. `429`: rate-limit webtext `200715`. Invalid email: `{ type: "EmailNotValidResult" }` |
| `/api/account/otp/create/{0}` | POST | `{ email, memberId }` (fallback when `memberEmail` absent) | Same handler as above |
| `/api/account/otp/verify/{publicProfileId}` | POST | `{ otp, email }` (`otp` = 5 digits) | `200`: emits `otpVerified` with response data. `429`: webtext `200714`. Default error: webtext `200705` |
| `/api/account/check-profile` | POST | `{ publicProfileId }` | Returns boolean `hasPassword` |
| `/Account/CheckLogin` | POST | `{ email, password }` | Returns `account` object (`hasError`, `continuationUrl`, etc.) |
| `/Account/CheckCredentials` | — | Configured in `/retrieve*`, `/my-wish-lists`, `/account/sign-in` | Exact payload schema **INFERRED** (not invoked) |
| `/api/account/external-login` | POST | `{ token, provider }` (`google`, `facebook`, `apple`) | `200`: returns `{ email }` (emits `signed-in`); errors trigger `errorSignIn(status)` |
| `/api/eventwishlist/standard-login-addwishroute` | POST | Configured on `/gift-finder` | Exact runtime payload **UNKNOWN** |
| `/api/eventwishlist/external-login-addwishroute` | POST | Configured on `/gift-finder` | Exact runtime payload **UNKNOWN** |

## 3. Wish-List & EventWishlist Endpoints (VERIFIED — `DTymlrVmCopyoWGT.js`, `CyxK5nxuKInhP2V_.js`, `page_configs_selected.txt`)

| Endpoint | Method | Request Payload | Notes |
|---|---|---|---|
| `/EventWishlist/CheckEmail` | POST | Configured on `/my-wish-lists/create` | Exact payload **UNKNOWN** |
| `/EventWishlist/CheckWishlistName` | POST | `{ name, wishlistEvent, publicMemberId, publicMemberTimecode }` | Returns `{ errorName }` or advances `?step=details` via `history.pushState` |
| `/EventWishlist/AddWishlist` | POST | `{ wishlistEvent, wishlistName, gender, age, publicMemberId, publicMemberTimecode }` | Returns `{ success, continuationUrl, errorName }` |
| `/my-wish-lists/create?step={s}&id={id}&timecode={tc}` | POST | Step query params | Step logging |
| `/api/eventwishlist/find-or-createwishlist[/{memberId}/{memberTimecode}]` | POST | Empty/contextual | Called from Gift Finder before adding gift |
| `/api/eventwishlist/createwishlist[/{memberId}/{memberTimecode}]` | POST | Empty/contextual | Creates wishlist from Gift Finder |
| `/api/eventwishlist/add-wishgift/{wishlistId}/{profileId}/{productId}` | POST | `{}` | Adds Gift Finder product to wishlist |
| `/api/eventwishlist/delete-wishgift/` | — | Configured in `addWishGiftUrls` | Exact method/params **INFERRED** |

## 4. Gift Finder & External Azure Functions (VERIFIED — `CyxK5nxuKInhP2V_.js`, `DM43VpOApxJWv_kG2.js`, `page_configs_summary.txt`)
All external Azure Function URLs carry `?code=<REDACTED>` in public HTML configs:
- `POST https://gf-search.drawnames.in/api/SearchGifts?code=<REDACTED>` — search/filter; handles `{ result: "In process" | "Cache expired" | "Not found" }` or product list array.
- `POST https://gf-details.drawnames.in/api/GiftDetail?code=<REDACTED>` — fetches full gift details.
- `POST https://gf-merchants.drawnames.in/api/GetMerchants?code=<REDACTED>` — `{ config: shopCountry }`.
- `POST https://gf-categories.drawnames.in/api/GetCategories?code=<REDACTED>` — `{ gender, ageRange, config: shopCountry }`.
- `POST https://gf-wishgiftdetails.drawnames.in/api/WishGiftDetails?code=<REDACTED>` — `{ ids, config }`.
- `POST https://gf-searchkeywords.drawnames.in/api/SearchKeywords?code=<REDACTED>` — search keyword suggestions.
- `POST https://gf-selectwishgift.drawnames.in/api/SelectWishGift?code=<REDACTED>` — wishlist selection logging.
- `POST https://dningiftrecommendationsfa.azurewebsites.net/api/GetGiftRecommendations?code=<REDACTED>` — AI search returning `{ searchTerms, uniqueCode }`; takes `{ BudgetFrom, BudgetTo, Campaign, ... }`.
- Internal Gift Finder routes: `POST /gifts/getdetails`, `POST /api/amazongifts/logselect/{id}?source=...&profile=...&giftsession=...`, `POST /api/amazongifts/logselectsearch/{id}?...`, `POST /api/amazongifts/checkstalevisit`, `POST /api/profile/interests`, `GET /Redirect/ToExternal/?uri=...`.

## 5. Helpdesk & Telemetry Endpoints (VERIFIED — `lnEmP7gCvQLYV4Qy2.js`, `Cw9P5RFMm07qPOf_2.js`)
- `POST /api/helpdesk/question` — `{ question }` → `{ answer, traceId }`; `429` shows helpdesk email fallback (`webtexts[312]`).
- `POST /api/helpdesk/feedback` — `{ traceId, feedback }`.
- `POST /Logging/PageviewDetails` — client analytics/UX telemetry (errors silently ignored).

## 6. Secret Santa Generator State Machine (VERIFIED — `CiGTu-1u_K3DHOOC.js`)
```mermaid
stateDiagram-v2
    [*] --> Step0_YourName
    Step0_YourName --> Step1_Names : Continue (skip server check in new flow)
    Step1_Names --> Step2_Exclusions : POST /lottery/checknames OK
    Step1_Names --> Step1_Names : hasError
    Step2_Exclusions --> Step3_Event : POST /lottery/checkexcludes OK
    Step2_Exclusions --> Step2_Exclusions : hasError or stale timestamp
    Step3_Event --> Step4_EventDate : POST /lottery/checkgroupname OK
    Step4_EventDate --> Step5_Budget : Next
    Step5_Budget --> Step6_Message : Next
    Step6_Message --> Step7_Email : POST /lottery/checkmessage OK
    Step7_Email --> Step8_OTP : userRequiresAuthentication
    Step7_Email --> Submitted : POST /lottery/checkdetails OK (pre-auth)
    Step8_OTP --> Submitted : OTP verified (UNKNOWN post-OTP response)
    Step8_OTP --> Step7_Email : change email
    Submitted --> [*] : clear sessionStorage, redirect continuationUrl or /lottery/add/finished
```
*Step-back navigation* (`stepBack`) simply decrements `currentPage` (for `>= 1`). Back-button (`popstate`) clears `?step` URL param once `lotteryCreated || currentPage >= stepOtpCode`.
