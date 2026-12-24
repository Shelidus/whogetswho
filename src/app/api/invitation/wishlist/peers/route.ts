import { createRuntimeWishlistApi } from '@/lib/wishlists/route-runtime';

export async function POST(request: Request) {
  return createRuntimeWishlistApi().listWishlistPeers(request);
}
