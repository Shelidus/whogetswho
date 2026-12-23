import {
  createDrizzleSessionStore,
  getSessionFromToken,
  readCookieFromHeader,
  SESSION_COOKIE_NAME,
} from '@/lib/auth/session';
import { getEnv } from '@/lib/env';
import { createGroupCompletionApiHandlers } from './completion-api';
import { createDrizzleGroupCompletionStore } from './completion-drizzle-store';

export function createRuntimeGroupCompletionApi() {
  const env = getEnv();
  const store = createDrizzleGroupCompletionStore();
  return createGroupCompletionApiHandlers({
    store,
    appOrigin: env.NEXT_PUBLIC_APP_URL,
    inviteTokenSecret: env.INVITE_TOKEN_SECRET,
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
