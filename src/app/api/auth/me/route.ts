import { NextResponse } from 'next/server';
import {
  createDrizzleSessionStore,
  getSessionFromToken,
  readCookieFromHeader,
  SESSION_COOKIE_NAME,
} from '@/lib/auth/session';
import { getEnv } from '@/lib/env';

export async function GET(request: Request) {
  const rawToken = readCookieFromHeader(request.headers.get('cookie'), SESSION_COOKIE_NAME);
  if (!rawToken) {
    return NextResponse.json({ user: null }, { status: 200 });
  }

  const env = getEnv();
  const session = await getSessionFromToken(rawToken, {
    store: createDrizzleSessionStore(),
    sessionSecret: env.SESSION_SECRET,
  });

  if (!session) {
    return NextResponse.json({ user: null }, { status: 200 });
  }

  return NextResponse.json(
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
