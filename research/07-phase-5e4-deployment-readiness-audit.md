# Phase 5E.4 — Final Deployment Readiness Audit

**Date:** 2026-12-24  
**Target Stack:** Next.js 16.5.3 (App Router), React 19, TypeScript, Drizzle ORM, Neon PostgreSQL, Vercel, Resend  
**Baseline Commit:** `58d90ae` (`Complete Phase 5E.3 browser and responsive QA`)  
**Audit Mode:** Read-only inspection (no production deployment, no production DB access, no migrations applied, no emails sent, no DNS/env changes).

---

## 1. Executive Summary

The application codebase is architecturally sound for a **Vercel + Neon PostgreSQL + Resend** deployment: `next build` succeeds cleanly, `ConsoleMailProvider` is blocked in production, session/OTP/invite secrets are validated lazily with ≥ 32-character minimums, security headers (including nonce CSP and production HSTS) are enforced, and all 5 Drizzle migrations (`0000`–`0004`) are ordered and consistent with `src/lib/db/schema.ts`.

However, the project is **NOT YET READY FOR PRODUCTION LAUNCH (NO-GO until pre-launch configuration and gated steps are completed)** because external infrastructure, production environment variables, custom domain + Resend DNS verification, and production Neon migrations have not yet been executed. (The full PostgreSQL integration suite — `27/27` tests across `8` suites, including Phase 5D.4 `reservations.integration.test.ts` — subsequently passed against the isolated `drawnames-test` Neon database.)

---

## 2. Deployment Readiness Scorecard

| Area | Status | Highest Severity | Summary |
|---|---|---|---|
| **A. Vercel Deployment Readiness** | Conditional | MEDIUM | `next build` passes; missing `engines.node` / `vercel.json` pinning and `NEXT_PUBLIC_APP_URL` preview/prod alignment |
| **B. Neon PostgreSQL Readiness** | Blocked (Pre-Launch) | HIGH | Pooling (`pg.Pool`) & migrations (`0000`–`0004`) are ready and `27/27` integration tests passed on `drawnames-test`, but production DB is unmigrated |
| **C. Environment Variables & Secrets** | Conditional | HIGH | `.env.example` & `src/lib/env.ts` are clean and uncommitted; `NEXT_PUBLIC_APP_URL` and `EMAIL_FROM` have unsafe defaults if omitted in production |
| **D. Email Delivery Readiness (Resend)** | Blocked (External) | HIGH | `ResendMailProvider` is implemented cleanly, but Resend account, API key, and verified sender domain DNS (`SPF`/`DKIM`) are **UNKNOWN** |
| **E. Security & App Configuration** | Ready | LOW | Nonce CSP, HSTS (prod), `HttpOnly`/`SameSite=Lax`/`Secure` cookies, CSRF, bounded JSON, and secret redaction are verified |
| **F. Operational Readiness** | Conditional | MEDIUM | `GET /api/health` is implemented; no external error tracking (e.g. Sentry), uptime alerting, or Resend fetch timeout is configured |
| **G. Domain & Deployment Config** | Blocked (External) | HIGH | Custom domain, HTTPS cert, canonical `NEXT_PUBLIC_APP_URL`, and Resend DNS records are **UNKNOWN** |

---

## 3. Detailed Findings & Evidence

### A. Vercel Deployment Readiness
- **[VERIFIED — INFORMATIONAL] Production build & App Router compatibility**: `npm run build` (`next build`, Next.js `16.5.3` Turbopack) builds all 27 static/dynamic routes and `src/proxy.ts` cleanly (`package.json`, `next.config.ts`).
- **[VERIFIED — LOW] No Node.js version pin (`engines.node` or `.nvmrc`)**: `package.json` omits `engines.node` and the repository has no `.nvmrc` or `vercel.json`. Local environment runs Node `v26.4.0`. Vercel Project Settings should explicitly select an LTS runtime (Node `20.x` or `22.x`).
- **[VERIFIED — MEDIUM] Preview deployments vs `NEXT_PUBLIC_APP_URL` CSRF & invite links**: `src/lib/env.ts:42` defaults `NEXT_PUBLIC_APP_URL` to `http://localhost:3000`. In `isSameOriginRequest` (`src/lib/auth/csrf.ts`), mutating requests compare `Origin` against `NEXT_PUBLIC_APP_URL`, and invite links use `NEXT_PUBLIC_APP_URL` as their base. If `NEXT_PUBLIC_APP_URL` is unset on Vercel Production or points to a different domain than the preview/production host, all mutations return `403 FORBIDDEN_ORIGIN` and invite links point to `localhost:3000`.
- **[INFERRED — LOW] Serverless runtime assumptions**: All API routes use Node.js built-ins (`node:crypto`, `node:net` for Mailpit, `pg` TCP pool in `src/lib/db/index.ts`), so routes must remain on the Node.js serverless runtime (Vercel default) rather than Edge runtime.

### B. Neon PostgreSQL Production Readiness
- **[VERIFIED — INFORMATIONAL] Serverless pooling configuration**: `src/lib/db/index.ts:15-20` reuses a `globalThis.pgPool` singleton (`max: 5` in production, `idleTimeoutMillis: 30_000`, `connectionTimeoutMillis: 10_000`) and exports `closeDbPool()`. Appropriate for Vercel Fluid Compute / serverless functions when `DATABASE_URL` uses Neon's `-pooler` endpoint with `?sslmode=require`.
- **[VERIFIED — INFORMATIONAL] Migration sequence consistency**: `drizzle/meta/_journal.json` lists `0000_smart_mole_man` through `0004_add_invite_deliveries` in order, matching `src/lib/db/schema.ts`. `drizzle.config.ts` uses `DATABASE_URL` for `drizzle-kit migrate`.
- **[VERIFIED — HIGH] Production migrations not yet applied**: Migrations `0000`–`0004` have not been applied to any production database (explicitly gated on manual approval and Neon snapshot backup).
- **[VERIFIED — INFORMATIONAL] Full PostgreSQL integration suite verified on `drawnames-test`**: `npm run test:integration` passed **`27/27` tests across `8` suites** against the isolated `drawnames-test` Neon database, including Phase 5D.4 (`tests/integration/reservations.integration.test.ts`).
- **[UNKNOWN — MEDIUM] Neon production tier limits & PITR retention**: Exact Neon plan connection limits, compute autosuspend wake latency, and point-in-time recovery (PITR) window depend on the operator's Neon account tier.

### C. Environment Variables & Secrets
- **[VERIFIED — INFORMATIONAL] No committed secrets**: `git ls-files ".env*"` shows only `.env.example`. `.env.local` is untracked/ignored. `process.env` is only read in `src/lib/env.ts`, `src/lib/db/index.ts`, `src/app/api/health/route.ts`, and `src/proxy.ts`.
- **[VERIFIED — HIGH] Unsafe production fallbacks if required overrides are omitted**: `src/lib/env.ts:42,49` provides defaults `NEXT_PUBLIC_APP_URL="http://localhost:3000"` and `EMAIL_FROM="Secret Santa <noreply@example.com>"`. Neither causes `getEnv()` to throw in `NODE_ENV=production` if forgotten, which would silently break CSRF/links or cause Resend `4xx` rejections.
- **[VERIFIED — INFORMATIONAL] Secret length & mail policy enforcement**: `SESSION_SECRET`, `OTP_SECRET`, and `INVITE_TOKEN_SECRET` require ≥ 32 characters (`src/lib/env.ts:45-47`), and `assertMailProviderPolicy` (`src/lib/env.ts:62-71`) throws if `NODE_ENV=production` and `EMAIL_PROVIDER="console"`, or if `EMAIL_PROVIDER="resend"` without `RESEND_API_KEY`.

### D. Email Delivery Readiness (Resend)
- **[VERIFIED — INFORMATIONAL] Zero-SDK Resend adapter & privacy**: `ResendMailProvider` (`src/lib/mail/provider.ts:70-115`) posts to `https://api.resend.com/emails` and discards provider response bodies on error (`res.body?.cancel()`), preventing recipient/content leakage into logs.
- **[VERIFIED — INFORMATIONAL] Local adapters isolated**: `ConsoleMailProvider` is blocked in production (`src/lib/env.ts:65-67`), and `MailpitMailProvider` is only selected when `EMAIL_PROVIDER="mailpit"`.
- **[VERIFIED — LOW] No explicit `fetch` timeout on Resend request**: `ResendMailProvider.send` (`src/lib/mail/provider.ts:79`) does not pass `signal: AbortSignal.timeout(...)`, meaning a hung upstream socket could hold a serverless invocation until Vercel's function timeout.
- **[UNKNOWN — HIGH] Resend domain verification & sender identity**: Production `EMAIL_FROM` domain ownership, Resend API key provisioning, and DNS `SPF`/`DKIM`/`DMARC` records are external to the repository and require operator setup.

### E. Security & Application Configuration
- **[VERIFIED — INFORMATIONAL] Security headers & CSP**: `src/proxy.ts` + `src/lib/security/csp.ts` emit per-request nonce CSP (`object-src 'none'`, `frame-ancestors 'none'`, `upgrade-insecure-requests` in prod); `next.config.ts` emits `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, and production-only `Strict-Transport-Security: max-age=31536000; includeSubDomains`.
- **[VERIFIED — INFORMATIONAL] Cookies & sessions**: `ss_session` uses `httpOnly: true`, `sameSite: 'lax'`, `secure: isProduction`, fixed 30-day TTL (`src/lib/auth/session.ts`).
- **[VERIFIED — INFORMATIONAL] Rate limiting & proxy trust**: PostgreSQL-backed sliding-window rate limits (`rate_limits` table) work across serverless instances. `TRUSTED_PROXY_HOPS` defaults to `0` (`src/lib/env.ts:43`), which disables IP-based OTP throttling unless set to `1` behind Vercel's proxy.
- **[VERIFIED — INFORMATIONAL] Health endpoint safety**: `GET /api/health` (`src/app/api/health/route.ts`) returns only `{ status, db, timestamp }` with `Cache-Control: private, no-store` and never leaks connection strings or driver errors.

### F. Operational Readiness
- **[VERIFIED — MEDIUM] No external error tracking or log aggregation**: Only `console.error` (with redacted error names) exists in API handlers. Adding Vercel Log Drains or Sentry (with PII/token scrubbing) is recommended post-launch.
- **[VERIFIED — INFORMATIONAL] Backup & rollback**: Neon branch/snapshot backup before `drizzle-kit migrate` is documented in `docs/deployment.md`. Vercel provides instant deployment rollback for application code; additive-only migrations (`0003`, `0004`) minimize rollback risk.

### G. Domain & Deployment Configuration
- **[UNKNOWN — HIGH] Custom domain, HTTPS & DNS**: Production domain selection, Vercel domain binding + TLS provisioning, and matching `NEXT_PUBLIC_APP_URL` + `EMAIL_FROM` domain DNS records require operator action.

---

## 4. Missing Configuration & Infrastructure Requirements

1. **Neon Production Project/Branch**: Separate production database (never `drawnames-test`), with both pooled (`-pooler`) and direct connection strings.
2. **Vercel Project**: Connected to repository, Node.js 20.x/22.x LTS selected, all production env vars configured.
3. **Resend Account & Domain**: Verified sending domain (`SPF` + `DKIM` TXT/CNAME records) and production `RESEND_API_KEY`.
4. **Custom Domain & TLS**: Production domain bound in Vercel with HTTPS active and matching `NEXT_PUBLIC_APP_URL`.

---

## 5. Production Environment Variable Checklist (Names Only)

| Variable | Classification | Production Requirement |
|---|---|---|
| `DATABASE_URL` | **Required** | Neon **pooled** (`-pooler`) URL with `?sslmode=require` (use **direct** URL temporarily when running `drizzle-kit migrate`) |
| `NEXT_PUBLIC_APP_URL` | **Required (override default)** | Exact canonical HTTPS origin (e.g. `https://your-domain.com`), no trailing slash/path/query |
| `SESSION_SECRET` | **Required** | Unique 64-hex-char random secret (`crypto.randomBytes(32).toString('hex')`) |
| `OTP_SECRET` | **Required** | Unique 64-hex-char random secret (distinct from `SESSION_SECRET`) |
| `INVITE_TOKEN_SECRET` | **Required** | Unique 64-hex-char random secret (distinct from `SESSION_SECRET` & `OTP_SECRET`) |
| `EMAIL_PROVIDER` | **Required** | Must be `"resend"` in production (`"console"` throws) |
| `EMAIL_FROM` | **Required (override default)** | Verified Resend sender, e.g. `MerryMeet <noreply@your-domain.com>` |
| `RESEND_API_KEY` | **Required** | Production Resend API key |
| `TRUSTED_PROXY_HOPS` | **Recommended** | Set to `"1"` on Vercel so `X-Forwarded-For` IP rate-limiting works |
| `LOG_LEVEL` | **Optional** | `"info"` (default) or `"warn"` |
| `MAILPIT_HOST` / `MAILPIT_PORT` | **Dev-only** | Do not set in production |
| `TEST_DATABASE_URL` / `ALLOW_DISPOSABLE_TEST_DB` | **Test-only** | Never set in production |

---

## 6. Database Migration & Backup Plan

1. Create a Neon snapshot/branch backup of the target database before any DDL.
2. Verify all 5 migrations (`0000`–`0004`) on a disposable/preview branch first (`npm run test:integration` against `drawnames-test` including `reservations.integration.test.ts`).
3. With explicit approval, run `npx drizzle-kit migrate` from a local/CI shell using the **direct (unpooled)** production `DATABASE_URL` (never `drizzle-kit push`, never from serverless runtime).
4. Verify `__drizzle_migrations` contains entries `0`–`4` and `GET /api/health` returns `200 { status: "ok", db: "ok" }`.

---

## 7. Email Domain & Resend Setup Requirements

1. Add and verify your sending domain in Resend (configure `SPF` and `DKIM` DNS records; add `DMARC` policy).
2. Generate a production `RESEND_API_KEY` scoped to email sending.
3. Set `EMAIL_PROVIDER="resend"` and `EMAIL_FROM` to an address on the verified domain.
4. Confirm `NEXT_PUBLIC_APP_URL` matches the live HTTPS domain so invitation `/i#<token>` links in emails resolve to the production site.

---

## 8. Vercel Deployment Checklist

- [ ] Set Node.js version to 20.x or 22.x LTS in Vercel Project Settings (or add `engines.node`).
- [ ] Configure all Production environment variables from Section 5.
- [ ] Keep `Build Command` as `npm run build` and `Install Command` as `npm ci`.
- [ ] Run production database migrations (`0000`–`0004`) before routing live traffic to the new build.
- [ ] Bind custom domain, verify HTTPS certificate, and verify `GET /api/health` returns `200 { status: "ok", db: "ok" }`.
- [ ] Complete Phase 5E.2 manual accessibility spot checks (NVDA/VoiceOver, 320px reflow, 200% zoom) and authenticated E2E smoke check.

---

## 9. Security & Operational Risks

- **Omitted `NEXT_PUBLIC_APP_URL` or `EMAIL_FROM`**: Silent fallback to `localhost:3000` / `example.com` breaks CSRF and emails.
- **Omitted `TRUSTED_PROXY_HOPS="1"`**: IP-based OTP rate limiting becomes a no-op (`'unknown'`), leaving only per-email throttles active.
- **No `AbortSignal.timeout` on Resend `fetch`**: Potential slow-hang on upstream Resend outage.
- **No external error monitoring**: Runtime 500s are visible only in Vercel function logs unless a log drain/error tracker is attached.

---

## 10. Recommended Remediation Order

1. **Pre-launch verification (local/test)**: Run full `npm run test:integration` (including `reservations.integration.test.ts`) against `drawnames-test`, plus manual Phase 5E.2 accessibility checks.
2. **External provisioning**: Set up Neon production database, Resend verified domain + API key, custom domain, and Vercel Production env vars.
3. **Optional small code hardening (if desired before launch)**: Pin `engines.node` in `package.json`, require explicit `NEXT_PUBLIC_APP_URL` & non-`example.com` `EMAIL_FROM` when `NODE_ENV=production` in `src/lib/env.ts`, and add `AbortSignal.timeout(10_000)` to `ResendMailProvider.send`.
4. **Gated migration & deploy**: Snapshot Neon prod → `npx drizzle-kit migrate` (direct URL) → deploy Vercel build → verify `/api/health` and run a single controlled smoke test.

---

## 11. Items Requiring Explicit Operator Approval

- Provisioning/configuring production Vercel, Neon, Resend, and DNS records.
- Running `npx drizzle-kit migrate` against the production Neon database.
- Any optional code hardening in `src/lib/env.ts`, `package.json`, or `src/lib/mail/provider.ts`.
- Sending a live production smoke-test OTP/invite email.

---

## 12. Final Recommendation

**NO-GO for immediate production launch** — **CONDITIONAL GO** once:
1. Full `npm run test:integration` (all 8 suites / 27 tests) passes on `drawnames-test`.
2. Production Vercel env vars, custom domain, and Resend verified sender domain are configured.
3. Migrations `0000`–`0004` are applied to the backed-up production Neon database and `GET /api/health` returns `200 { status: "ok", db: "ok" }`.
