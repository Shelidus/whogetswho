import { createDrizzleRateLimitStore } from '@/lib/auth/rate-limit';
import { getEnv } from '@/lib/env';
import { createReservationApiHandlers } from '@/lib/reservations/api';
import { createDrizzleReservationStore } from '@/lib/reservations/drizzle-store';

export function createRuntimeReservationApi() {
  const env = getEnv();
  return createReservationApiHandlers({
    store: createDrizzleReservationStore(),
    appOrigin: env.NEXT_PUBLIC_APP_URL,
    inviteTokenSecret: env.INVITE_TOKEN_SECRET,
    rateLimitStore: createDrizzleRateLimitStore(),
  });
}
