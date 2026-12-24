import { createDrizzleRateLimitStore } from '@/lib/auth/rate-limit';
import { getEnv } from '@/lib/env';
import { createRevealApiHandlers } from './reveal-api';
import { createDrizzleRevealStore } from './reveal-drizzle-store';

export function createRuntimeRevealApi() {
  const env = getEnv();
  return createRevealApiHandlers({
    store: createDrizzleRevealStore(),
    appOrigin: env.NEXT_PUBLIC_APP_URL,
    inviteTokenSecret: env.INVITE_TOKEN_SECRET,
    rateLimitStore: createDrizzleRateLimitStore(),
  });
}
