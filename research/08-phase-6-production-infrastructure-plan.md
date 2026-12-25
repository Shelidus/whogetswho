# Phase 6.1 — Production Infrastructure Preflight Plan

**Date:** 2026-12-24  
**Baseline Commit:** `2b76018` (`Complete Phase 5E.4 deployment readiness audit and hardening`)  
**Target Stack:** Next.js `16.5.3` (App Router), React `19.3.1`, Drizzle ORM `0.45.4`, Neon PostgreSQL, Vercel, Mailjet (with legacy Resend adapter retained)
**Mode:** Read-only preflight plan (no infrastructure created, no migrations applied, no emails sent, no DNS/Vercel settings changed).

---

## 1. Vercel Production Setup

- **Framework & Build**:
  - Framework Preset: **Next.js** (App Router + `src/proxy.ts` middleware).
  - Install Command: `npm ci`
  - Build Command: `npm run build` (`next build`)
  - Output Directory: `.next` (Vercel default)
- **Node.js Runtime**:
  - `package.json` declares `"engines": { "node": ">=20.9.0" }` (matching Next.js `16.5.3` minimum).
  - Select **Node.js 22.x LTS** (Active LTS) in Vercel Project Settings → *General → Node.js Version*.
  - All API routes use Node.js runtime (`pg`, `node:crypto`, `node:net`); do not switch API routes to Edge runtime.
- **Preview vs. Production Separation**:
  - **Production**: Bound to `main` branch and custom production domain (`NEXT_PUBLIC_APP_URL=https://<your-domain>`), using **production** Neon DB, **production** secrets, and `EMAIL_PROVIDER="resend"`.
  - **Preview**: Must **never** share the production Neon database or production `SESSION_SECRET`/`OTP_SECRET`/`INVITE_TOKEN_SECRET`. Either leave Preview deployments disabled for DB-mutating routes or bind Preview to a separate non-production Neon branch with its own `NEXT_PUBLIC_APP_URL` matching the preview origin (otherwise `isSameOriginRequest` rejects mutations with `403 FORBIDDEN_ORIGIN`).
- **Deployment & Rollback**:
  - Because `getEnv()` is evaluated lazily at request time (`src/lib/env.ts:112-124`), `next build` succeeds without runtime secrets, while missing/unsafe production env vars fail fast on the first request.
  - Application rollback: Instant Rollback to the previous Vercel deployment in the Vercel Dashboard. Keep DB migrations additive (`0003`, `0004` pattern) so rolled-back code remains schema-compatible.

---

## 2. Neon Production Database Plan

- **Separate Production Project**:
  - Create a **new, dedicated Neon project** (e.g., `merrymeet-prod`).
  - Keep the existing `drawnames-test` Neon project strictly isolated for `npm run test:integration` (`TEST_DATABASE_URL`). Never point `drawnames-test` at production or run integration tests against production.
- **Connection Strings & Pooling**:
  - **Runtime (`DATABASE_URL` in Vercel)**: Use the Neon **pooled** connection string (`-pooler` hostname) with `?sslmode=require`. Matches `src/lib/db/index.ts:14-19` (`pg.Pool` singleton `max: 5` in prod, `idleTimeoutMillis: 30_000`, `connectionTimeoutMillis: 10_000`).
  - **Migrations (`drizzle-kit migrate`)**: Use the Neon **direct (unpooled)** connection string in a temporary local shell session only (never committed, never stored in `.env*` permanently).
- **Migration Order (`0000`–`0004`)**:
  1. `0000_smart_mole_man.sql` — core tables (`users`, `sessions`, `otp_challenges`, `groups`, `participants`, `exclusions`, `assignments`, `wishlists`, `wishlist_items`, `gift_reservations`, `rate_limits`), enums, constraints.
  2. `0001_steady_whiplash.sql` — schema alignment/updates.
  3. `0002_productive_karen_page.sql` — schema alignment/updates.
  4. `0003_add_group_draw_round.sql` — adds `groups.draw_round` (`>= 1`) and `assignments.draw_round`.
  5. `0004_add_invite_deliveries.sql` — adds metadata-only `invite_deliveries` table and composite FK.
- **Verification Before & After Migrations**:
  - *Before*: Confirm `drizzle/meta/_journal.json` has entries `0`–`4`, confirm target `DATABASE_URL` is the **new** production Neon project (not `drawnames-test`), and create a Neon snapshot/branch backup.
  - *Apply*: Run `npx drizzle-kit migrate` using the direct production URL (never `drizzle-kit push`).
  - *After*: Verify `__drizzle_migrations` has all 5 applied tags (`0000`–`0004`), all 12 application tables exist, and `GET /api/health` returns `200 { "status": "ok", "db": "ok" }`.
- **Backup & Recovery**:
  - Take a manual Neon snapshot/branch before every migration.
  - Verify Neon PITR / restore-to-branch retention on your selected Neon plan before launch.

---

## 3. Custom Domain & HTTPS Plan

- **Canonical Origin**:
  - Choose one canonical hostname (e.g., `https://merrymeet.app` or `https://www.merrymeet.app`). Redirect the non-canonical host (`www` ↔ apex) in Vercel Domains so `Origin` and `NEXT_PUBLIC_APP_URL` always match.
- **DNS & Vercel Verification**:
  - Add the domain in Vercel Project → *Settings → Domains*.
  - Configure DNS at your registrar as instructed by Vercel (typically `A` record `@ → 76.76.21.21` for apex, `CNAME` `www → cname.vercel-dns.com`, plus TXT verification record if required).
- **HTTPS / TLS**:
  - Vercel automatically provisions and renews Let's Encrypt TLS certificates once DNS propagates.
  - `next.config.ts` emits `Strict-Transport-Security: max-age=31536000; includeSubDomains` in production, and `src/lib/security/csp.ts` emits `upgrade-insecure-requests`.
- **Checks Needed**:
  - Confirm domain ownership/registrar access and verify `NEXT_PUBLIC_APP_URL` matches the exact canonical `https://` origin (no trailing slash, path, query, or port).

---

## 4. Production Email Plan (Mailjet)

- **Provider Configuration**:
  - `EMAIL_PROVIDER="mailjet"` (`src/lib/env.ts` blocks `"console"` in production; `ResendMailProvider` is retained as an optional legacy adapter).
  - `MailjetMailProvider` (`src/lib/mail/provider.ts`) uses Mailjet Send API v3.1 (`https://api.mailjet.com/v3.1/send`) with HTTP Basic Auth (`MAILJET_API_KEY:MAILJET_SECRET_KEY`), a `10_000 ms` `AbortSignal.timeout`, and discards provider error bodies.
- **Sender Domain & DNS Records**:
  - Confirmed active domain: `whogetswho.dpdns.org` with active Mailjet sender `no-reply@whogetswho.dpdns.org`.
  - Ensure SPF, DKIM, and DMARC DNS records remain active for `whogetswho.dpdns.org`.
- **`EMAIL_FROM`**:
  - Set to `WhoGetsWho <no-reply@whogetswho.dpdns.org>` (or `no-reply@whogetswho.dpdns.org`). `assertProductionConfigPolicy` (`src/lib/env.ts`) rejects `@example.com` in production.
- **Safe Production Email Testing Procedure**:
  - After deploying the Mailjet-enabled build and setting Vercel env vars, test with a single controlled OTP sign-in to an operator-owned inbox and one controlled group invite to a second operator-owned inbox; inspect Mailjet delivery logs (never log raw tokens/OTPs).

---

## 5. Production Environment Variables Checklist (Names Only)

| Variable | Purpose | Required / Optional | Vercel Scope | How to Obtain / Generate |
|---|---|---|---|---|
| `DATABASE_URL` | Runtime PostgreSQL connection | **Required** | Production | Neon Console → `merrymeet-prod` → Pooled (`-pooler`) URL with `?sslmode=require` |
| `NEXT_PUBLIC_APP_URL` | Canonical origin for CSRF & `/i#<token>` links | **Required** | Production | Exact canonical HTTPS domain (e.g. `https://your-domain.com`) |
| `SESSION_SECRET` | HMAC-SHA256 key for `ss_session` cookie | **Required** | Production | `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
| `OTP_SECRET` | HMAC-SHA256 key for 6-digit OTP challenges | **Required** | Production | Separate 32-byte random hex secret (same command, distinct value) |
| `INVITE_TOKEN_SECRET` | HMAC-SHA256 key for `/i#<token>` links | **Required** | Production | Separate 32-byte random hex secret (same command, distinct value) |
| `EMAIL_PROVIDER` | Selects production mail transport | **Required** | Production | Set literal `mailjet` |
| `EMAIL_FROM` | Verified `From` header for OTP & invites | **Required** | Production | `WhoGetsWho <no-reply@whogetswho.dpdns.org>` |
| `MAILJET_API_KEY` | Mailjet Send API v3.1 API key | **Required** | Production | Mailjet Dashboard → API Key Management |
| `MAILJET_SECRET_KEY` | Mailjet Send API v3.1 secret key | **Required** | Production | Mailjet Dashboard → API Key Management |
| `RESEND_API_KEY` | Legacy Resend REST API authentication | **Optional** | Omit unless `resend` | Omit when `EMAIL_PROVIDER="mailjet"` |
| `TRUSTED_PROXY_HOPS` | Trusted proxy count for `X-Forwarded-For` | **Recommended** | Production | Set `1` for Vercel edge proxy |
| `LOG_LEVEL` | Application log verbosity | **Optional** | Production | Set `info` or `warn` |
| `MAILPIT_HOST` / `MAILPIT_PORT` | Local SMTP test server | **Dev-only** | Local only | Omit in Vercel |
| `TEST_DATABASE_URL` / `ALLOW_DISPOSABLE_TEST_DB` | Isolated integration DB guards | **Test-only** | Local/CI test only | Omit in Vercel Production |

---

## 6. Ordered Deployment & Rollback Checklist

1. **Provision Infrastructure**: Create Neon `merrymeet-prod` project, Resend account + verified domain DNS, Vercel project (Node `22.x` LTS), and custom domain DNS.
2. **Configure Vercel Environment**: Set all Production env vars from Section 5; verify `NEXT_PUBLIC_APP_URL` and `EMAIL_FROM` match live domains.
3. **Backup & Approve Migration**: Snapshot `merrymeet-prod` in Neon; obtain explicit approval to run migrations.
4. **Apply Migrations (`0000`–`0004`)**: Run `npx drizzle-kit migrate` locally/CI against **direct** `merrymeet-prod` URL; verify `__drizzle_migrations` and 12 tables.
5. **Deploy to Vercel**: Trigger Production deployment of verified commit; confirm `next build` succeeds.
6. **Health Check**: Verify `GET https://<domain>/api/health` returns `200 { "status": "ok", "db": "ok" }`.
7. **Auth & OTP Smoke Test**: On `/sign-in`, request 6-digit OTP to an operator inbox, verify delivery via Resend, sign in, confirm `/dashboard` loads and `ss_session` cookie has `HttpOnly; Secure; SameSite=Lax`.
8. **Wizard & Group Management Smoke Test**: Create a test group on `/create`, add a participant, test exclusions, run draw/redraw, confirm organiser console shows zero assignments.
9. **Invitation, Reveal, Wishlist & Reservation Smoke Test**: Open `/i#<token>` in a separate private browser, verify fragment is stripped, accept invite, reveal match, add/edit wishlist item, reserve & cancel gift, verify owner/organiser see no reservation actor.
10. **Email Delivery Check**: Send one optional invite email via group console to an operator inbox; verify `invite_deliveries` records metadata only.
11. **Rollback Procedure (if any check fails)**:
    - *App defect*: Use Vercel **Instant Rollback** to the prior deployment.
    - *Severe DB issue*: Restore `merrymeet-prod` from the pre-migration Neon snapshot/branch before re-enabling traffic.
