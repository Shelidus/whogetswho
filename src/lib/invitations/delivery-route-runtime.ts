import { createDrizzleRateLimitStore } from '@/lib/auth/rate-limit';
import { getRequestSessionUser } from '@/lib/auth/request-session';
import { getEnv } from '@/lib/env';
import { getMailProvider } from '@/lib/mail/provider';
import { createInviteDeliveryApiHandlers } from './delivery-api';
import { createDrizzleInviteDeliveryStore } from './delivery-drizzle-store';

export function createRuntimeInviteDeliveryApi() {
  const env = getEnv();
  return createInviteDeliveryApiHandlers({
    store: createDrizzleInviteDeliveryStore(),
    mailProvider: getMailProvider(),
    providerName: env.EMAIL_PROVIDER,
    appOrigin: env.NEXT_PUBLIC_APP_URL,
    inviteTokenSecret: env.INVITE_TOKEN_SECRET,
    rateLimitStore: createDrizzleRateLimitStore(),
    authenticate: getRequestSessionUser,
  });
}
