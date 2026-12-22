import { createDrizzleRateLimitStore } from '@/lib/auth/rate-limit';
import {
  createDrizzleSessionStore,
  getSessionFromToken,
  readCookieFromHeader,
  SESSION_COOKIE_NAME,
} from '@/lib/auth/session';
import { getEnv } from '@/lib/env';
import { createExclusionApiHandlers } from './api';
import { createDrizzleExclusionStore } from './drizzle-store';

export function createRuntimeExclusionApi() {
  const env = getEnv();
  const store = createDrizzleExclusionStore();
  return createExclusionApiHandlers({
    store,
    appOrigin: env.NEXT_PUBLIC_APP_URL,
    rateLimitStore: createDrizzleRateLimitStore(),
    trustedProxyHops: env.TRUSTED_PROXY_HOPS,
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
