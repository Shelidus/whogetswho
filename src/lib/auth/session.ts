import { and, eq, gt } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { sessions, users } from '@/lib/db/schema';
import { generateCapabilityToken, hashCapabilityToken } from './crypto';

export const SESSION_COOKIE_NAME = 'ss_session';
/** Fixed absolute 30-day session lifetime; sessions are not extended on use. */
export const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;

export interface SessionUser {
  id: string;
  email: string;
  displayName: string | null;
  createdAt: Date;
}

export interface AuthenticatedSession {
  sessionId: string;
  user: SessionUser;
  expiresAt: Date;
}

export interface SessionStore {
  upsertUserByEmail(email: string): Promise<SessionUser>;
  insertSession(params: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
  }): Promise<{ id: string; expiresAt: Date }>;
  findValidSession(tokenHash: string, now: Date): Promise<AuthenticatedSession | null>;
  deleteByTokenHash(tokenHash: string): Promise<void>;
}

export function createDrizzleSessionStore(db = getDb()): SessionStore {
  return {
    async upsertUserByEmail(email) {
      const normalized = email.trim().toLowerCase();
      await db.insert(users).values({ email: normalized }).onConflictDoNothing();
      const rows = await db
        .select({
          id: users.id,
          email: users.email,
          displayName: users.displayName,
          createdAt: users.createdAt,
        })
        .from(users)
        .where(eq(users.email, normalized))
        .limit(1);
      const user = rows[0];
      if (!user) {
        throw new Error('Failed to retrieve or create user.');
      }
      return user;
    },

    async insertSession({ userId, tokenHash, expiresAt }) {
      const rows = await db
        .insert(sessions)
        .values({ userId, tokenHash, expiresAt })
        .returning({ id: sessions.id, expiresAt: sessions.expiresAt });
      const row = rows[0];
      if (!row) {
        throw new Error('Failed to create session.');
      }
      return row;
    },

    async findValidSession(tokenHash, now) {
      const rows = await db
        .select({
          sessionId: sessions.id,
          expiresAt: sessions.expiresAt,
          id: users.id,
          email: users.email,
          displayName: users.displayName,
          createdAt: users.createdAt,
        })
        .from(sessions)
        .innerJoin(users, eq(sessions.userId, users.id))
        .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, now)))
        .limit(1);

      const row = rows[0];
      if (!row) return null;
      return {
        sessionId: row.sessionId,
        expiresAt: row.expiresAt,
        user: {
          id: row.id,
          email: row.email,
          displayName: row.displayName,
          createdAt: row.createdAt,
        },
      };
    },

    async deleteByTokenHash(tokenHash) {
      await db.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
    },
  };
}

export async function createSessionForEmail(
  email: string,
  deps: { store: SessionStore; sessionSecret: string; now?: Date },
): Promise<{ rawToken: string; user: SessionUser; expiresAt: Date }> {
  const now = deps.now ?? new Date();
  const user = await deps.store.upsertUserByEmail(email);
  const rawToken = generateCapabilityToken();
  const tokenHash = hashCapabilityToken('session', rawToken, deps.sessionSecret);
  const expiresAt = new Date(now.getTime() + SESSION_TTL_SECONDS * 1000);

  await deps.store.insertSession({ userId: user.id, tokenHash, expiresAt });
  // Never log `rawToken`.
  return { rawToken, user, expiresAt };
}

export async function getSessionFromToken(
  rawToken: string | undefined | null,
  deps: { store: SessionStore; sessionSecret: string; now?: Date },
): Promise<AuthenticatedSession | null> {
  if (!rawToken || rawToken.length < 32) {
    return null;
  }
  const tokenHash = hashCapabilityToken('session', rawToken, deps.sessionSecret);
  return deps.store.findValidSession(tokenHash, deps.now ?? new Date());
}

export async function revokeSessionToken(
  rawToken: string | undefined | null,
  deps: { store: SessionStore; sessionSecret: string },
): Promise<void> {
  if (!rawToken) return;
  const tokenHash = hashCapabilityToken('session', rawToken, deps.sessionSecret);
  await deps.store.deleteByTokenHash(tokenHash);
}

export function buildSessionCookieOptions(expiresAt: Date, isProduction: boolean) {
  return {
    name: SESSION_COOKIE_NAME,
    httpOnly: true,
    secure: isProduction,
    sameSite: 'lax' as const,
    path: '/',
    expires: expiresAt,
  };
}

export function buildExpiredSessionCookieOptions(isProduction: boolean) {
  return {
    name: SESSION_COOKIE_NAME,
    value: '',
    httpOnly: true,
    secure: isProduction,
    sameSite: 'lax' as const,
    path: '/',
    maxAge: 0,
  };
}

export function readCookieFromHeader(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key !== name) continue;
    const rawValue = part.slice(idx + 1).trim();
    if (!rawValue) return null;
    try {
      return decodeURIComponent(rawValue);
    } catch {
      // Malformed percent-encoding must behave like a missing/invalid cookie
      // rather than throwing a URIError through auth routes.
      return null;
    }
  }
  return null;
}
