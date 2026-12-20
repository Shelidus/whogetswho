# Secret Santa Planner

An independent, clean-room full-stack Secret Santa & gift exchange platform built with **Next.js (App Router, TypeScript)**, **Tailwind CSS**, **shadcn/ui**, **Zod**, **Drizzle ORM**, and **PostgreSQL (Neon)**.

See [docs/architecture.md](docs/architecture.md) for the approved architecture, schema, matching engine guarantees, and security design.
See [docs/api-groups.md](docs/api-groups.md) for implemented group-management API contracts and current limitations.

## Key Design Principles

- **Passwordless 6-digit email OTP** (10-minute TTL, hashed at rest, rate-limited).
- **Strict organiser privacy**: organisers can never see participants' secret assignments.
- **Mutual exclusions by default**, with optional one-way exclusions.
- **Separated matching engine**: exact feasibility check (Hopcroft–Karp) decoupled from cryptographically random assignment generation.
- **Pluggable email delivery**: `console` / `mailpit` for local development, `resend` REST API for production.

## Prerequisites

- **Node.js** 22+ and **npm** 10+
- **PostgreSQL** database — either:
  - [Neon](https://neon.tech/) free tier (no Docker required), **or**
  - Local PostgreSQL 16 + Mailpit via Docker (`docker compose up -d`).

## Local Setup

1. **Install dependencies**

   ```bash
   npm install
   ```

2. **Configure environment variables**

   ```bash
   cp .env.example .env.local
   ```

   Generate three distinct 32-byte hex secrets for `SESSION_SECRET`, `OTP_SECRET`, and `INVITE_TOKEN_SECRET`:

   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```

   Set `DATABASE_URL` to your Neon or local PostgreSQL connection string.
   Keep `EMAIL_PROVIDER="console"` (or `"mailpit"` once Docker Mailpit is running).

3. **Optional local Postgres & Mailpit**

   ```bash
   docker compose up -d
   ```

   Mailpit UI will be available at `http://localhost:8025`.

4. **Generate / apply database migrations**

   ```bash
   npm run db:generate
   npm run db:migrate
   ```

5. **Run development server**
   ```bash
   npm run dev
   ```
   Open `http://localhost:3000` and verify `http://localhost:3000/api/health`.

## Scripts

| Command                           | Purpose                                     |
| --------------------------------- | ------------------------------------------- |
| `npm run dev`                     | Start Next.js dev server                    |
| `npm run build`                   | Production build                            |
| `npm run lint`                    | Run ESLint                                  |
| `npm run format` / `format:check` | Format / verify code with Prettier          |
| `npm run typecheck`               | TypeScript strict type checking             |
| `npm run test`                    | Run Vitest unit tests                       |
| `npm run test:e2e`                | Run Playwright E2E tests (desktop & mobile) |
| `npm run db:generate`             | Generate SQL migration from Drizzle schema  |
| `npm run db:migrate`              | Apply SQL migrations to PostgreSQL          |
| `npm run db:studio`               | Open Drizzle Studio database inspector      |

## Implemented Group APIs

The authenticated group API supports metadata creation, organiser-scoped listing with pagination, organiser-only detail, updates while a group is `draft` or `open`, and idempotent archival. See [docs/api-groups.md](docs/api-groups.md) for request/response semantics and the intentional exclusion of participant/exclusion management and deletion.

## Deployment (Vercel + Neon + Resend)

1. Provision a free Neon PostgreSQL project and copy its pooled `DATABASE_URL`.
2. Deploy this repository to Vercel (Hobby free tier) and set all variables from `.env.example` (`EMAIL_PROVIDER="resend"`, `RESEND_API_KEY`, unique random secrets).
3. Run `npm run db:migrate` against the production `DATABASE_URL` before traffic goes live.

## Repository Layout

- `src/app/` — Next.js App Router pages and API route handlers
- `src/components/` — Reusable UI components (`shadcn/ui` ready)
- `src/lib/db/` — Drizzle schema (`schema.ts`) and pooled Postgres client (`index.ts`)
- `src/lib/mail/` — Pluggable `MailProvider` (`console`, `mailpit`, `resend`)
- `src/lib/env.ts` — Zod-validated lazy environment loader
- `tests/` — Vitest unit tests (`tests/unit`) and Playwright E2E specs (`tests/e2e`)
- `docs/` — Architecture and API documentation (`docs/architecture.md`, `docs/api-groups.md`)
- `research/` — Prior clean-room requirements research
