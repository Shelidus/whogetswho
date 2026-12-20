# 03 — Domain Model & Business Rules

## Configuration Limits (VERIFIED — `research/modelconfig_detail.json`)
| Setting | Value | Meaning |
|---|---|---|
| `minGroupSize` | `3` | Minimum participants required to draw names |
| `maxGroupSize` | `500` | Maximum group size |
| `intervalExtraMembers` | `3` | Empty participant input slots added/maintained in batches of 3 |
| `messageMaxTextLength` | `2048` | Max length of invitation message |
| `inviteLater` | `false` | Feature flag disabling deferred invites in this locale config |
| `isFeatureAllowExcludingOrganizerEnabled` | `true` | Organiser can choose not to draw a name (`participatesInDraw: false`) |
| `budgetCurrency` | `₹` | Indian Rupee (`\u20B9`) |

## Enumerations (VERIFIED — `modelconfig_detail.json`, `page_configs_selected.txt`)
- **`lotteryType`**: `General=1`, `Sinterklaas=2`, `Kerst=3`, `Open=10`, `WishlistGroup=11`
- **`excludeOption`**: `Unknown=0`, `PreviousDraw=1`, `SetExcludes=2`, `NoExcludes=3`
- **`invitationType`**: `Email=0`, `Openlink=1`, `WhatsApp=2`, `Messenger=3`, `TextMessage=4`
- **`memberType`** (`/new-celebration`): `None=0`, `Contestant=1`, `Organiser=2`
- **`excludeType`** (per member exclusion edge, `exclusions_continue_log.json`): `1` observed for manually added mutual exclusions. **INFERRED**: distinguishes manual vs. previous-draw exclusions (exact enum table **UNKNOWN**).
- **Gender codes**: differ between wish-list creation (`Female="2"`, `Male="1"`, `None of the above="0"`) and Gift Finder filter (`Female="F"`, `Male="M"`, `None of the above="U"`).

## INR Budget Model (VERIFIED — `modelconfig_detail.json`)
Values are stored as **integer minor units (paise = INR × 100)**:
- Global `budgetList` (19 tiers): `25000` (₹250), `50000` (₹500), `75000` (₹750), `100000` (₹1,000), `125000` (₹1,250), `150000` (₹1,500), `175000` (₹1,750), `200000` (₹2,000), `250000` (₹2,500), `300000` (₹3,000), `375000` (₹3,750), `400000` (₹4,000), `500000` (₹5,000), `750000` (₹7,500), `1000000` (₹10,000), `1250000` (₹12,500), `2500000` (₹25,000), `3750000` (₹37,500), `5000000` (₹50,000).
- Note: `selectedEvents[].eb` also includes lower INR presets (`10000` = ₹100, `20000` = ₹200, `30000` = ₹300).

## Preset Events (`selectedEvents`, 11 entries — VERIFIED)
Localized for India (`y: 2026` / `2027`, max budget `mb: 5000000`):
1. Secret Santa (23–25 Dec 2026)
2. Christmas (23–25 Dec 2026)
3. New Year’s Eve (31 Dec 2026 – 4 Jan 2027)
4. Diwali (24, 25, 30 Dec 2026) *(note: platform-configured dates)*
5. World Children’s Day (25 Dec 2026, 7 Jan 2027)
6. Valentine's Day (20 Dec 2026, 14 Feb 2027)
7. Raksha Bandhan (25 Dec 2026)
8. Eid (9 Mar 2027)
9. Mother’s Day (no preset dates, 2027)
10. Father’s Day (no preset dates, 2027)
11. Other (`id: "0"`, no preset dates, `theme: null`)

Each preset carries `id`, `n` (name), `ed` (suggested dates with `dv`, `v`, `fv`), `eb` (suggested budgets), `y` (year), `mb` (max budget), and `theme.primary` RGB string.

## Lottery / Celebration Entity Schema (VERIFIED — `exclusions_continue_log.json`)
```json
{
  "id": "string|null",
  "timecode": "string|null",
  "isHistory": false,
  "invitationType": "enum|null",
  "multipleDraws": 1,
  "excludesType": 2,
  "groupName": "string|null",
  "errorGroupName": "string|null",
  "eventDate": "ISO string|null",
  "eventId": "string|null",
  "budget": "int paise|null",
  "budgetCurrency": "₹",
  "message": "string|null",
  "initialMessage": "string",
  "errorMessage": "string|null",
  "showPostAddress": false,
  "showImport": false,
  "members": ["Member[]"],
  "drawMembers": ["Member[]"],
  "numMembers": 4,
  "previousExcludesPossible": false,
  "numMinExcludesMembers": 4,
  "hasMembersWithExcludes": true,
  "continuationUrl": "string|null",
  "publicOrganiserId": "string|null",
  "publicTimecode": "string|null",
  "resendLotteryConfirmationUrl": "string|null",
  "hasError": false,
  "errorNames": "string|null",
  "errorExcludes": "string|null",
  "infoHistoryExcludes": "string|null",
  "errorDetails": "string|null",
  "timestamp": 1797686617159,
  "transactionId": "string|null",
  "transactionTimecode": "string|null",
  "inviteLater": false
}
```
Notice `members` vs. `drawMembers`: when the organiser opts out (`participatesInDraw: false`), `drawMembers` represents only active drawing participants.

## Member Entity Schema (VERIFIED — `exclusions_continue_log.json`)
```json
{
  "id": "uuid",
  "isNew": false,
  "name": "string",
  "nameChangeName": "string|null",
  "email": "string|null",
  "errorName": "string|null",
  "errorEmail": "string|null",
  "errorNameChange": false,
  "showNameChange": false,
  "isOrganizer": false,
  "possibleExcludes": [],
  "excludes": [{ "id": "target-member-uuid", "excludeType": 1 }],
  "excludesReadonly": null,
  "initialParticipatesInDraw": true,
  "participatesInDraw": true
}
```
*Observation*: In the unauthenticated `/lottery/checkexcludes` response, `isOrganizer` was `false` even for `"REA Organizer"` (member[0]); organiser identity appears tracked positionally (`members[0]`) during draft creation (**VERIFIED** in `BkR68O7WxMChD-Gg.js`).

## Validation Rules & Error Messages (VERIFIED)
- **Email validator** (`Cw9P5RFMm07qPOf_2.js` → `getEmailErrorWebtextId`):
  - Trims & lowercases input.
  - Empty → `100303` ("Enter an email address.")
  - Length > 320 → `100316` ("The email address is incorrect or can not be checked at the moment. Start again please.")
  - More than one `@` → `100304` ("An email address can only contain one @.")
  - Missing `@` → `100305` ("The @ in the email address is missing.")
  - Empty local part (before `@`) → `100306` ("The letters before the @ in the email address are missing.")
  - Local part > 64 chars → `100316`
  - **No domain/TLD regex on client**: deeper email validation happens server-side (`type: "EmailNotValidResult"` on OTP create).
- **OTP code validator** (`BtW3mHVAE-hlCWpR.js`):
  - Digits-only sanitization, max 5 chars, exact match `/^\d{5}$/`.
  - Auto-submits on 5th digit typed or valid 5-digit paste.
  - Code lifetime: 15 minutes stated in `/retrieve`, `/retrieve-last-year`, `/my-wish-lists` copy.
- **Exclusions minimum** (`modelconfig_summary.txt`, `exclusions_continue_log.json`):
  - `numMinExcludesMembers: 4` (for 4-member group; webtext `13502`: "Your group is too small for exclusions.") — matches mathematical fact that 3-person derangements cannot tolerate arbitrary exclusions without breaking feasibility.
- **Draft session invalidation** (`CiGTu-1u_K3DHOOC.js`):
  - Clears `sessionStorage["lottery"]` when `isHistory` is true, `multipleDraws !== 1`, `eventId` mismatches URL context, or after `lotteryCreated = true`.
- **Optimistic concurrency / stale-response guard**:
  - Client stamps `timestamp = Date.now()` and checks `n.lottery.timestamp == this.lotterySubmittedTimestamp` to discard out-of-order validation responses (`checkexcludes`).

## Unknown Business Rules (UNKNOWN)
- Exact server-side matching/derangement algorithm and tie-breaking / retry limits for impossible exclusion graphs.
- Exact server-side rules for duplicate member names, profanity/blocklist filtering (`100334: "{0} is not a valid group name."`), and OTP rate-limit thresholds (`429`).
- Exact meaning of `excludeType` values other than `1` and `multipleDraws` values other than `1`.
