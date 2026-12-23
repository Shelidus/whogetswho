import { createDrizzleRateLimitStore } from '@/lib/auth/rate-limit';
import { getRequestSessionUser } from '@/lib/auth/request-session';
import { getEnv } from '@/lib/env';
import { createInvitationApiHandlers } from './api';
import { createDrizzleInvitationStore } from './drizzle-store';

export function createRuntimeInvitationApi() {
  const env = getEnv();
  return createInvitationApiHandlers({
    store: createDrizzleInvitationStore(),
    appOrigin: env.NEXT_PUBLIC_APP_URL,
    inviteTokenSecret: env.INVITE_TOKEN_SECRET,
    rateLimitStore: createDrizzleRateLimitStore(),
    authenticateOptional: getRequestSessionUser,
  });
}
