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
  attempts: number;
  expiresAt: Date;
  consumedAt: Date | null;
  createdAt: Date;
}

export interface OtpStore {
  getLatestChallenge(email: string, purpose: OtpPurpose): Promise<OtpChallengeRecord | null>;
  /** Invalidates active unconsumed challenges for `(email, purpose)` and inserts a new one atomically. */
  replaceActiveChallenge(params: {
    email: string;
    purpose: OtpPurpose;
    codeHash: string;
    expiresAt: Date;
    now: Date;
  }): Promise<OtpChallengeRecord>;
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
        .where(and(eq(otpChallenges.email, email), eq(otpChallenges.purpose, purpose)))
        .orderBy(desc(otpChallenges.createdAt))
        .limit(1);
      return rows[0] ?? null;
    },

    async replaceActiveChallenge({ email, purpose, codeHash, expiresAt, now }) {
      return db.transaction(async (tx) => {
        await tx
          .update(otpChallenges)
          .set({ consumedAt: now })
          .where(
            and(
              eq(otpChallenges.email, email),
              eq(otpChallenges.purpose, purpose),
              isNull(otpChallenges.consumedAt),
            ),
          );

        const inserted = await tx
          .insert(otpChallenges)
          .values({
            email,
            purpose,
            codeHash,
            attempts: 0,
            expiresAt,
            createdAt: now,
          })
          .returning();

        const row = inserted[0];
        if (!row) {
          throw new Error('Failed to create OTP challenge.');
        }
        return row;
      });
    },

    async claimAttempt(id, maxAttempts, now) {
      const rows = await db
        .update(otpChallenges)
        .set({ attempts: sql`${otpChallenges.attempts} + 1` })
        .where(
          and(
            eq(otpChallenges.id, id),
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
        .where(and(eq(otpChallenges.id, id), isNull(otpChallenges.consumedAt)))
        .returning({ id: otpChallenges.id });
      return rows.length === 1;
    },
  };
}

export type RequestOtpResult =
  | { status: 'sent'; cooldownSeconds: number; expiresInSeconds: number }
  | { status: 'cooldown'; retryAfterSeconds: number }
  | { status: 'rate_limited'; retryAfterSeconds: number };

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

  const ipLimit = await consumeRateLimit(
    { key: `otp:req:ip:${params.clientIp}`, limit: OTP_IP_HOURLY_LIMIT, windowSeconds: 3600 },
    deps.rateLimitStore,
    now,
  );
  if (!ipLimit.allowed) {
    return { status: 'rate_limited', retryAfterSeconds: ipLimit.retryAfterSeconds };
  }

  const emailLimit = await consumeRateLimit(
    { key: `otp:req:email:${email}`, limit: OTP_EMAIL_HOURLY_LIMIT, windowSeconds: 3600 },
    deps.rateLimitStore,
    now,
  );
  if (!emailLimit.allowed) {
    return { status: 'rate_limited', retryAfterSeconds: emailLimit.retryAfterSeconds };
  }

  const latest = await deps.otpStore.getLatestChallenge(email, params.purpose);
  if (latest) {
    const elapsedSeconds = (now.getTime() - latest.createdAt.getTime()) / 1000;
    if (elapsedSeconds < OTP_RESEND_COOLDOWN_SECONDS) {
      return {
        status: 'cooldown',
        retryAfterSeconds: Math.max(1, Math.ceil(OTP_RESEND_COOLDOWN_SECONDS - elapsedSeconds)),
      };
    }
  }

  const code = generateOtpCode();
  const codeHash = hashOtpCode(email, params.purpose, code, deps.otpSecret);
  const expiresAt = new Date(now.getTime() + OTP_TTL_SECONDS * 1000);

  await deps.otpStore.replaceActiveChallenge({
    email,
    purpose: params.purpose,
    codeHash,
    expiresAt,
    now,
  });

  const emailMessage = buildOtpEmail({
    to: email,
    code,
    purpose: params.purpose,
    expiresInMinutes: Math.floor(OTP_TTL_SECONDS / 60),
  });
  // Never log `code` or `emailMessage.text`.
  await deps.mailProvider.send(emailMessage);

  return {
    status: 'sent',
    cooldownSeconds: OTP_RESEND_COOLDOWN_SECONDS,
    expiresInSeconds: OTP_TTL_SECONDS,
  };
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

  const ipLimit = await consumeRateLimit(
    { key: `otp:verify:ip:${params.clientIp}`, limit: 30, windowSeconds: 900 },
    deps.rateLimitStore,
    now,
  );
  if (!ipLimit.allowed) {
    return { status: 'rate_limited', retryAfterSeconds: ipLimit.retryAfterSeconds };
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
