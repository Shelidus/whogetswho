import { and, desc, eq, gt, isNull, lt, sql } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { otpChallenges } from '@/lib/db/schema';
import type { MailProvider } from '@/lib/mail/provider';
import { buildOtpEmail } from '@/lib/mail/templates';
import { generateOtpCode, hashOtpCode, type OtpPurpose, timingSafeHexEqual } from './crypto';
import { consumeRateLimit, type RateLimitStore } from './rate-limit';

export const OTP_TTL_SECONDS = 10 * 60; // 10 minutes (approved decision)
export const OTP_RESEND_COOLDOWN_SECONDS = 60;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_EMAIL_HOURLY_LIMIT = 5;
export const OTP_IP_HOURLY_LIMIT = 20;

export interface OtpChallengeRecord {
  id: string;
  email: string;
  codeHash: string;
  purpose: OtpPurpose;
  deliveryStatus: 'pending' | 'sent' | 'failed';
  attempts: number;
  expiresAt: Date;
  consumedAt: Date | null;
  createdAt: Date;
}

export interface OtpStore {
  getLatestChallenge(email: string, purpose: OtpPurpose): Promise<OtpChallengeRecord | null>;
  /** Reserves a pending challenge under a per-email/purpose PostgreSQL advisory lock. */
  reserveChallenge(params: {
    email: string;
    purpose: OtpPurpose;
    codeHash: string;
    expiresAt: Date;
    now: Date;
  }): Promise<{ challenge: OtpChallengeRecord } | { cooldownSeconds: number }>;
  /** Activates a pending challenge after delivery and invalidates earlier challenges atomically. */
  completeDelivery(id: string, now: Date): Promise<boolean>;
  /** Marks an undelivered challenge unusable while leaving prior sent codes untouched. */
  failDelivery(id: string): Promise<void>;
  /**
   * Atomically increments `attempts` iff the challenge is unconsumed, unexpired,
   * and strictly below `maxAttempts`. Returns the updated challenge or `null`.
   */
  claimAttempt(id: string, maxAttempts: number, now: Date): Promise<OtpChallengeRecord | null>;
  /**
   * Atomically marks a challenge as consumed iff it is currently unconsumed.
   * Returns `true` if this caller consumed it, `false` if already consumed (replay).
   */
  consumeChallenge(id: string, now: Date): Promise<boolean>;
}

export function createDrizzleOtpStore(db = getDb()): OtpStore {
  return {
    async getLatestChallenge(email, purpose) {
      const rows = await db
        .select()
        .from(otpChallenges)
        .where(
          and(
            eq(otpChallenges.email, email),
            eq(otpChallenges.purpose, purpose),
            eq(otpChallenges.deliveryStatus, 'sent'),
          ),
        )
        .orderBy(desc(otpChallenges.createdAt))
        .limit(1);
      return rows[0] ?? null;
    },

    async reserveChallenge({ email, purpose, codeHash, expiresAt, now }) {
      return db.transaction(async (tx) => {
        const lockKey = `otp:${purpose}:${email}`;
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`);

        const latestRows = await tx
          .select()
          .from(otpChallenges)
          .where(and(eq(otpChallenges.email, email), eq(otpChallenges.purpose, purpose)))
          .orderBy(desc(otpChallenges.createdAt))
          .limit(1);
        const latest = latestRows[0];
        if (latest && latest.deliveryStatus !== 'failed') {
          const elapsedSeconds = (now.getTime() - latest.createdAt.getTime()) / 1000;
          if (elapsedSeconds < OTP_RESEND_COOLDOWN_SECONDS) {
            return {
              cooldownSeconds: Math.max(
                1,
                Math.ceil(OTP_RESEND_COOLDOWN_SECONDS - elapsedSeconds),
              ),
            };
          }
        }
        const createdAt =
          latest && latest.createdAt.getTime() >= now.getTime()
            ? new Date(latest.createdAt.getTime() + 1)
            : now;

        const inserted = await tx
          .insert(otpChallenges)
          .values({
            email,
            purpose,
            codeHash,
            deliveryStatus: 'pending',
            attempts: 0,
            expiresAt,
            createdAt,
          })
          .returning();

        const row = inserted[0];
        if (!row) {
          throw new Error('Failed to create OTP challenge.');
        }
        return { challenge: row };
      });
    },

    async completeDelivery(id, now) {
      return db.transaction(async (tx) => {
        const currentRows = await tx
          .select()
          .from(otpChallenges)
          .where(eq(otpChallenges.id, id))
          .limit(1);
        const current = currentRows[0];
        if (!current || current.deliveryStatus !== 'pending') return false;

        const lockKey = `otp:${current.purpose}:${current.email}`;
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`);
        const latestRows = await tx
          .select({ id: otpChallenges.id })
          .from(otpChallenges)
          .where(and(eq(otpChallenges.email, current.email), eq(otpChallenges.purpose, current.purpose)))
          .orderBy(desc(otpChallenges.createdAt))
          .limit(1);
        if (latestRows[0]?.id !== id) {
          await tx
            .update(otpChallenges)
            .set({ deliveryStatus: 'failed' })
            .where(and(eq(otpChallenges.id, id), eq(otpChallenges.deliveryStatus, 'pending')));
          return false;
        }

        await tx
          .update(otpChallenges)
          .set({ consumedAt: now })
          .where(
            and(
              eq(otpChallenges.email, current.email),
              eq(otpChallenges.purpose, current.purpose),
              isNull(otpChallenges.consumedAt),
              sql`${otpChallenges.id} <> ${id}`,
            ),
          );
        const updated = await tx
          .update(otpChallenges)
          .set({ deliveryStatus: 'sent' })
          .where(and(eq(otpChallenges.id, id), eq(otpChallenges.deliveryStatus, 'pending')))
          .returning({ id: otpChallenges.id });
        return updated.length === 1;
      });
    },

    async failDelivery(id) {
      await db
        .update(otpChallenges)
        .set({ deliveryStatus: 'failed' })
        .where(and(eq(otpChallenges.id, id), eq(otpChallenges.deliveryStatus, 'pending')));
    },

    async claimAttempt(id, maxAttempts, now) {
      const rows = await db
        .update(otpChallenges)
        .set({ attempts: sql`${otpChallenges.attempts} + 1` })
        .where(
          and(
            eq(otpChallenges.id, id),
            eq(otpChallenges.deliveryStatus, 'sent'),
            isNull(otpChallenges.consumedAt),
            gt(otpChallenges.expiresAt, now),
            lt(otpChallenges.attempts, maxAttempts),
          ),
        )
        .returning();
      return rows[0] ?? null;
    },

    async consumeChallenge(id, now) {
      const rows = await db
        .update(otpChallenges)
        .set({ consumedAt: now })
        .where(
          and(
            eq(otpChallenges.id, id),
            eq(otpChallenges.deliveryStatus, 'sent'),
            isNull(otpChallenges.consumedAt),
            gt(otpChallenges.expiresAt, now),
          ),
        )
        .returning({ id: otpChallenges.id });
      return rows.length === 1;
    },
  };
}

export type RequestOtpResult =
  | { status: 'sent'; cooldownSeconds: number; expiresInSeconds: number }
  | { status: 'cooldown'; retryAfterSeconds: number }
  | { status: 'rate_limited'; retryAfterSeconds: number }
  | { status: 'delivery_failed' };

export interface RequestOtpDeps {
  otpStore: OtpStore;
  rateLimitStore: RateLimitStore;
  mailProvider: MailProvider;
  otpSecret: string;
  now?: Date;
}

export async function requestEmailOtp(
  params: { email: string; purpose: OtpPurpose; clientIp: string },
  deps: RequestOtpDeps,
): Promise<RequestOtpResult> {
  const email = params.email.trim().toLowerCase();
  const now = deps.now ?? new Date();

  if (params.clientIp !== 'unknown') {
    const ipLimit = await consumeRateLimit(
      { key: `otp:req:ip:${params.clientIp}`, limit: OTP_IP_HOURLY_LIMIT, windowSeconds: 3600 },
      deps.rateLimitStore,
      now,
    );
    if (!ipLimit.allowed) {
      return { status: 'rate_limited', retryAfterSeconds: ipLimit.retryAfterSeconds };
    }
  }

  const emailLimit = await consumeRateLimit(
    { key: `otp:req:email:${email}`, limit: OTP_EMAIL_HOURLY_LIMIT, windowSeconds: 3600 },
    deps.rateLimitStore,
    now,
  );
  if (!emailLimit.allowed) {
    return { status: 'rate_limited', retryAfterSeconds: emailLimit.retryAfterSeconds };
  }

  const code = generateOtpCode();
  const codeHash = hashOtpCode(email, params.purpose, code, deps.otpSecret);
  const expiresAt = new Date(now.getTime() + OTP_TTL_SECONDS * 1000);

  const reservation = await deps.otpStore.reserveChallenge({
    email,
    purpose: params.purpose,
    codeHash,
    expiresAt,
    now,
  });
  if ('cooldownSeconds' in reservation) {
    return { status: 'cooldown', retryAfterSeconds: reservation.cooldownSeconds };
  }

  const emailMessage = buildOtpEmail({
    to: email,
    code,
    purpose: params.purpose,
    expiresInMinutes: Math.floor(OTP_TTL_SECONDS / 60),
  });
  // Never log `code` or `emailMessage.text`.
  try {
    await deps.mailProvider.send(emailMessage);
    const activated = await deps.otpStore.completeDelivery(reservation.challenge.id, now);
    if (!activated) {
      await deps.otpStore.failDelivery(reservation.challenge.id);
      await releaseRequestLimits(email, params.clientIp, deps.rateLimitStore, now);
      return { status: 'delivery_failed' };
    }
  } catch {
    await deps.otpStore.failDelivery(reservation.challenge.id);
    await releaseRequestLimits(email, params.clientIp, deps.rateLimitStore, now);
    return { status: 'delivery_failed' };
  }

  return {
    status: 'sent',
    cooldownSeconds: OTP_RESEND_COOLDOWN_SECONDS,
    expiresInSeconds: OTP_TTL_SECONDS,
  };
}

async function releaseRequestLimits(
  email: string,
  clientIp: string,
  store: RateLimitStore,
  now: Date,
): Promise<void> {
  const keys = [`otp:req:email:${email}`];
  if (clientIp !== 'unknown') keys.push(`otp:req:ip:${clientIp}`);
  await Promise.all(keys.map((key) => store.releaseOne(key, now)));
}

export type VerifyOtpResult =
  | { status: 'verified'; email: string; purpose: OtpPurpose }
  | { status: 'invalid' }
  | { status: 'expired' }
  | { status: 'too_many_attempts' }
  | { status: 'replayed' }
  | { status: 'rate_limited'; retryAfterSeconds: number };

export interface VerifyOtpDeps {
  otpStore: OtpStore;
  rateLimitStore: RateLimitStore;
  otpSecret: string;
  now?: Date;
}

export async function verifyEmailOtp(
  params: { email: string; purpose: OtpPurpose; code: string; clientIp: string },
  deps: VerifyOtpDeps,
): Promise<VerifyOtpResult> {
  const email = params.email.trim().toLowerCase();
  const code = params.code.trim();
  const now = deps.now ?? new Date();

  if (params.clientIp !== 'unknown') {
    const ipLimit = await consumeRateLimit(
      { key: `otp:verify:ip:${params.clientIp}`, limit: 30, windowSeconds: 900 },
      deps.rateLimitStore,
      now,
    );
    if (!ipLimit.allowed) {
      return { status: 'rate_limited', retryAfterSeconds: ipLimit.retryAfterSeconds };
    }
  }

  const latest = await deps.otpStore.getLatestChallenge(email, params.purpose);
  if (!latest) {
    return { status: 'invalid' };
  }
  if (latest.consumedAt !== null) {
    return { status: 'replayed' };
  }
  if (latest.expiresAt.getTime() <= now.getTime()) {
    return { status: 'expired' };
  }
  if (latest.attempts >= OTP_MAX_ATTEMPTS) {
    return { status: 'too_many_attempts' };
  }

  // Atomically claim one attempt before comparing to defeat parallel brute force.
  const claimed = await deps.otpStore.claimAttempt(latest.id, OTP_MAX_ATTEMPTS, now);
  if (!claimed) {
    const refreshed = await deps.otpStore.getLatestChallenge(email, params.purpose);
    if (refreshed?.consumedAt) return { status: 'replayed' };
    if (refreshed && refreshed.expiresAt.getTime() <= now.getTime()) return { status: 'expired' };
    return { status: 'too_many_attempts' };
  }

  const expectedHash = hashOtpCode(email, params.purpose, code, deps.otpSecret);
  if (!timingSafeHexEqual(expectedHash, claimed.codeHash)) {
    if (claimed.attempts >= OTP_MAX_ATTEMPTS) {
      return { status: 'too_many_attempts' };
    }
    return { status: 'invalid' };
  }

  const consumed = await deps.otpStore.consumeChallenge(claimed.id, now);
  if (!consumed) {
    return { status: 'replayed' };
  }

  return { status: 'verified', email, purpose: params.purpose };
}
