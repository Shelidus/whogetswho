import { getEnv } from '@/lib/env';
import {
  createDrizzleSessionStore,
  getSessionFromToken,
  readCookieFromHeader,
  SESSION_COOKIE_NAME,
  type AuthenticatedSession,
  type SessionUser,
} from './session';

/**
 * Resolves the optional session from an API request. Malformed cookies are
 * treated as signed out; database/provider failures still propagate.
 */
export async function getRequestSession(request: Request): Promise<AuthenticatedSession | null> {
  const rawToken = readCookieFromHeader(request.headers.get('cookie'), SESSION_COOKIE_NAME);
  if (!rawToken) return null;
  const env = getEnv();
  return getSessionFromToken(rawToken, {
    store: createDrizzleSessionStore(),
    sessionSecret: env.SESSION_SECRET,
  });
}

export async function getRequestSessionUser(request: Request): Promise<SessionUser | null> {
  const session = await getRequestSession(request);
  return session?.user ?? null;
}
