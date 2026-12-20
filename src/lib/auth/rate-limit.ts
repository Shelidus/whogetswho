import { and, eq, gt, sql } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { rateLimits } from '@/lib/db/schema';

export interface RateLimitRule {
  key: string;
  limit: number;
  windowSeconds: number;
}

export interface RateLimitResult {
  allowed: boolean;
  count: number;
  limit: number;
  retryAfterSeconds: number;
  windowResetAt: Date;
}

export interface RateLimitStore {
  /** Atomically increments the counter for `key` within its active window. */
  increment(
    key: string,
    windowSeconds: number,
    now: Date,
  ): Promise<{ count: number; windowResetAt: Date }>;
  /** Decrements one previously consumed attempt in its still-active window. */
  releaseOne(key: string, now: Date): Promise<void>;
}

/**
 * Atomic PostgreSQL fixed-window rate limiter using a single `INSERT ... ON CONFLICT`
 * statement, preventing race conditions under concurrent requests without Redis.
 */
export function createDrizzleRateLimitStore(db = getDb()): RateLimitStore {
  return {
    async increment(key: string, windowSeconds: number, now: Date) {
      const nextReset = new Date(now.getTime() + windowSeconds * 1000);
      const rows = await db
        .insert(rateLimits)
        .values({
          key,
          count: 1,
          windowResetAt: nextReset,
        })
        .onConflictDoUpdate({
          target: rateLimits.key,
          set: {
            count: sql`CASE WHEN ${rateLimits.windowResetAt} <= ${now} THEN 1 ELSE ${rateLimits.count} + 1 END`,
            windowResetAt: sql`CASE WHEN ${rateLimits.windowResetAt} <= ${now} THEN ${nextReset} ELSE ${rateLimits.windowResetAt} END`,
          },
        })
        .returning({
          count: rateLimits.count,
          windowResetAt: rateLimits.windowResetAt,
        });

      const row = rows[0];
      if (!row) {
        throw new Error('Failed to update rate limit counter.');
      }
      return row;
    },

    async releaseOne(key, now) {
      await db
        .update(rateLimits)
        .set({ count: sql`GREATEST(${rateLimits.count} - 1, 0)` })
        .where(and(eq(rateLimits.key, key), gt(rateLimits.windowResetAt, now)));
    },
  };
}

export async function consumeRateLimit(
  rule: RateLimitRule,
  store: RateLimitStore = createDrizzleRateLimitStore(),
  now: Date = new Date(),
): Promise<RateLimitResult> {
  if (rule.limit <= 0 || rule.windowSeconds <= 0) {
    throw new Error('Rate limit rule must have positive limit and windowSeconds.');
  }

  const { count, windowResetAt } = await store.increment(rule.key, rule.windowSeconds, now);
  const allowed = count <= rule.limit;
  const retryAfterSeconds = allowed
    ? 0
    : Math.max(1, Math.ceil((windowResetAt.getTime() - now.getTime()) / 1000));

  return {
    allowed,
    count,
    limit: rule.limit,
    retryAfterSeconds,
    windowResetAt,
  };
}
