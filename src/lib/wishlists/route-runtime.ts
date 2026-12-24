import { createDrizzleRateLimitStore } from '@/lib/auth/rate-limit';
import { getEnv } from '@/lib/env';
import { createWishlistApiHandlers } from '@/lib/wishlists/api';
import { createDrizzleWishlistStore } from '@/lib/wishlists/drizzle-store';

export function createRuntimeWishlistApi() {
  const env = getEnv();
  return createWishlistApiHandlers({
    store: createDrizzleWishlistStore(),
    appOrigin: env.NEXT_PUBLIC_APP_URL,
    inviteTokenSecret: env.INVITE_TOKEN_SECRET,
    rateLimitStore: createDrizzleRateLimitStore(),
  });
}
