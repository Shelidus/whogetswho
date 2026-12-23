import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { getEnv } from '@/lib/env';
import { buildSignInPath } from './redirect';
import {
  createDrizzleSessionStore,
  getSessionFromToken,
  SESSION_COOKIE_NAME,
  type AuthenticatedSession,
} from './session';

/** Server-component session lookup. Missing/malformed cookies mean signed out. */
export async function getPageSession(): Promise<AuthenticatedSession | null> {
  const cookieStore = await cookies();
  let rawToken: string | undefined;
  try {
    rawToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  } catch (error) {
    if (error instanceof URIError || error instanceof TypeError) return null;
    throw error;
  }
  if (!rawToken) return null;

  const env = getEnv();
  try {
    return await getSessionFromToken(rawToken, {
      store: createDrizzleSessionStore(),
      sessionSecret: env.SESSION_SECRET,
    });
  } catch (error) {
    // A malformed encoded cookie behaves as signed out. Database/provider
    // failures propagate so they are not misreported as a signed-out user.
    if (error instanceof URIError) return null;
    throw error;
  }
}

/** Protects a server-rendered page and remembers where to return after sign-in. */
export async function requirePageSession(nextPath: string): Promise<AuthenticatedSession> {
  const session = await getPageSession();
  if (!session) redirect(buildSignInPath(nextPath));
  return session;
}
