# Deployment Readiness & Database Integration Guide

> **Status (Phase 5E.4.1):** Static migration/schema consistency (`0000`–`0004`), connection pooling/health hardening, production env validation (`NEXT_PUBLIC_APP_URL` / `EMAIL_FROM` fail-closed in prod), `10s` Resend timeout, `engines.node >= 20.9.0`, and the full PostgreSQL integration & concurrency test suite (`27/27` passed across `8` suites on `drawnames-test`) are implemented and verified. Production database migrations remain unapplied until explicit deployment approval.

---

## 1. Required Environment Variables (Names Only)

Configure these in `.env.local` for local development or in Vercel Project Settings for production (never commit `.env*` files):

| Variable | Purpose | Production Notes |
|---|---|---|
| `DATABASE_URL` | PostgreSQL connection string | Use **Neon pooled** connection string (`-pooler`) with `?sslmode=require` at runtime; use **Neon direct** URL when running `drizzle-kit migrate`. |
| `NEXT_PUBLIC_APP_URL` | Canonical HTTP(S) origin | Exact origin (no path, query, fragment, or credentials), used for `/i#<token>` links and same-origin CSRF checks. |
| `SESSION_SECRET` | 32+ char hex/random secret | Used for HMAC-SHA256 session token hashing. |
| `OTP_SECRET` | 32+ char hex/random secret | Used for HMAC-SHA256 6-digit OTP challenge hashing. |
| `INVITE_TOKEN_SECRET` | 32+ char hex/random secret | Used for HMAC-SHA256 capability invite & open-join token hashing. |
| `EMAIL_PROVIDER` | `console` \| `mailpit` \| `mailjet` \| `resend` | Must be `mailjet` (active production provider) or `resend`; `console` is **blocked** when `NODE_ENV="production"`. |
| `EMAIL_FROM` | Sender address header | Verified domain sender (e.g. `WhoGetsWho <no-reply@whogetswho.dpdns.org>`). |
| `MAILJET_API_KEY` | Mailjet Send API v3.1 key | Required when `EMAIL_PROVIDER="mailjet"`. |
| `MAILJET_SECRET_KEY` | Mailjet Send API v3.1 secret | Required when `EMAIL_PROVIDER="mailjet"`. |
| `RESEND_API_KEY` | Resend REST API key | Optional legacy adapter; required only when `EMAIL_PROVIDER="resend"`. |
| `TRUSTED_PROXY_HOPS` | Integer `0..10` | Set to `1` behind Vercel's edge proxy so `X-Forwarded-For` IP rate limiting uses the real client IP safely. |
| `MAILPIT_HOST` / `MAILPIT_PORT` | Local SMTP host/port | Local development only (`127.0.0.1` / `1025`). |
| `TEST_DATABASE_URL` | Disposable test PostgreSQL URL | **Integration tests only** — must differ from `DATABASE_URL`; remote hosts also require `ALLOW_DISPOSABLE_TEST_DB=1` and an isolated test database name (e.g. `secret_santa_test` / `*_test`). |

---

## 2. Running PostgreSQL Integration & Concurrency Tests Locally

Unit tests (`npm run test`) are 100% independent of PostgreSQL. The real PostgreSQL suite lives in `tests/integration/` and uses `vitest.integration.config.ts`:

1. Provision a **disposable** PostgreSQL 16+ database (e.g., local Docker `docker compose up -d` or an isolated Neon test branch).
2. Set `TEST_DATABASE_URL` in your local shell (do not put production credentials here):
   - PowerShell: `$env:TEST_DATABASE_URL="postgresql://<user>:<pass>@localhost:5432/secret_santa_test"`
   - Bash: `export TEST_DATABASE_URL="postgresql://<user>:<pass>@localhost:5432/secret_santa_test"`
3. Run the suite:
   ```bash
   npm run test:integration
   ```
4. **Remote testing is disabled by default.** Safety guards in `tests/integration/helpers/test-db.ts` refuse to run if `NODE_ENV=production`, if `TEST_DATABASE_URL` is missing or equals `DATABASE_URL` (even when `ALLOW_DISPOSABLE_TEST_DB=1`), or for remote hosts unless both `ALLOW_DISPOSABLE_TEST_DB=1` and an isolated test database name (`*_test` / `test_*`) are provided. **Before running destructive tests against a remote database, the operator must manually verify that the target branch/database is an isolated, disposable test branch and not production or staging data.** Each test truncates only the 12 test-owned application tables between runs.

---

## 3. Deployment Readiness Audit (Vercel + Neon)

- **Node.js runtime**: `package.json` declares `"engines": { "node": ">=20.9.0" }` (matching Next.js `16.5.3` minimum). In Vercel Project Settings, select **Node.js 22.x LTS** (or `20.x` LTS).
- **Connection pooling & serverless lifecycle**: `src/lib/db/index.ts` reuses a `globalThis.pgPool` singleton (`max: 5` in production, `idleTimeoutMillis: 30_000`, `connectionTimeoutMillis: 10_000`) compatible with Vercel Fluid Compute / serverless functions, and exports `closeDbPool()` for clean teardown.
- **Health check**: `GET /api/health` runs `SELECT 1` via `pingDb()`, returns `200 { status: "ok", db: "ok" }` or `503 { status: "degraded", db: "error" }` with `Cache-Control: private, no-store`, and never leaks connection strings or driver errors.
- **Sensitive-data redaction**: `ConsoleMailProvider`, `MailjetMailProvider`, `ResendMailProvider`, `invite_deliveries`, and API error handlers never log or persist raw OTPs, session tokens, invite tokens, invite URLs, email bodies, or recipient email addresses.
- **Database indexes**:
  - Verified present in `0000`–`0004`: `assignments_unique_giver`, `assignments_unique_receiver`, `exclusions_unique_pair`, `participants_group_id_id_unique`, `participants_invite_token_hash_unique`, `sessions_token_hash_unique`, `sessions_user_id_idx`, `sessions_expires_at_idx`, `otp_challenges_email_purpose_created_idx`, `invite_deliveries_group_participant_created_idx`.
  - *Scale recommendation (future additive migration)*: as dashboard group counts grow, consider adding a composite index on `groups(organiser_user_id, created_at DESC, id DESC)` to optimize `listOwnedGroups` pagination.

---

## 4. Safe Production Migration Procedure (Manual Approval Required)

**Never** run `drizzle-kit push` against production or auto-migrate inside serverless request handlers. Always follow this gated sequence:

1. **Explicit approval & backup**: Obtain explicit approval to migrate production. In Neon, create a **snapshot / branch backup** before applying any DDL.
2. **Verify against staging/branch first**: Run `npx drizzle-kit migrate` against a Neon preview branch cloned from production and run smoke checks.
3. **Apply migrations sequentially**: Using the **direct (unpooled)** Neon connection string (in a temporary shell session, never committed):
   ```bash
   npx drizzle-kit migrate
   ```
   This applies pending files (`0000`–`0004`) in order and records them in `__drizzle_migrations`.
4. **Verify health & deploy**: Deploy the matching Next.js build to Vercel, confirm `GET /api/health` returns `200 { status: "ok", db: "ok" }`, and run a non-destructive read smoke test.
