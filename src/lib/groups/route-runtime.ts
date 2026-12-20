import {
  createDrizzleSessionStore,
  getSessionFromToken,
  readCookieFromHeader,
  SESSION_COOKIE_NAME,
} from '@/lib/auth/session';
import { getEnv } from '@/lib/env';
import { createDrizzleGroupStore } from './drizzle-store';
import { createGroupApiHandlers } from './api';

export function createRuntimeGroupApi() {
  const env = getEnv();
  const store = createDrizzleGroupStore();
  return createGroupApiHandlers({
    store,
    appOrigin: env.NEXT_PUBLIC_APP_URL,
    async authenticate(request) {
      let rawToken: string | null;
      try {
        rawToken = readCookieFromHeader(request.headers.get('cookie'), SESSION_COOKIE_NAME);
      } catch {
        return null;
      }
      if (!rawToken) return null;
      const session = await getSessionFromToken(rawToken, {
        store: createDrizzleSessionStore(),
        sessionSecret: env.SESSION_SECRET,
      });
      return session?.user ?? null;
    },
  });
}