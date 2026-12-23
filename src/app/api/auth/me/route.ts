import { authJsonResponse } from '@/lib/auth/http';
import {
  createDrizzleSessionStore,
  getSessionFromToken,
  readCookieFromHeader,
  SESSION_COOKIE_NAME,
} from '@/lib/auth/session';
import { getEnv } from '@/lib/env';

export async function GET(request: Request) {
  let rawToken: string | null;
  try {
    rawToken = readCookieFromHeader(request.headers.get('cookie'), SESSION_COOKIE_NAME);
  } catch {
    rawToken = null;
  }
  if (!rawToken) {
    return authJsonResponse({ user: null }, { status: 200 });
  }

  const env = getEnv();
  const session = await getSessionFromToken(rawToken, {
    store: createDrizzleSessionStore(),
    sessionSecret: env.SESSION_SECRET,
  });

  if (!session) {
    return authJsonResponse({ user: null }, { status: 200 });
  }

  return authJsonResponse(
    {
      user: {
        id: session.user.id,
        email: session.user.email,
        displayName: session.user.displayName,
        createdAt: session.user.createdAt.toISOString(),
      },
    },
    { status: 200 },
  );
}
