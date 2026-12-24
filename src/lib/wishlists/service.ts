import type {
  GiverWishlistProjection,
  OwnerWishlistItemProjection,
  OwnerWishlistProjection,
} from '@/lib/validation/schemas';
import {
  WishlistServiceError,
  type WishlistPeerSummary,
  type WishlistStore,
} from '@/lib/wishlists/types';

function invalidTokenError(): WishlistServiceError {
  return new WishlistServiceError(
    'INVALID_INVITATION_TOKEN',
    404,
    'This invitation link is invalid or has expired.',
  );
}

function groupNotEditableError(): WishlistServiceError {
  return new WishlistServiceError(
    'GROUP_NOT_EDITABLE',
    409,
    'This group is archived and its wish lists can no longer be edited.',
  );
}

export async function getOwnWishlistByTokenHash(
  store: WishlistStore,
  input: { tokenHash: string; now?: Date },
): Promise<{ wishlist: OwnerWishlistProjection }> {
  const result = await store.getOwnWishlist({
    tokenHash: input.tokenHash,
    now: input.now ?? new Date(),
  });

  if (result.status === 'invalid_token') {
    throw invalidTokenError();
  }

  return { wishlist: result.wishlist };
}

export async function updateOwnWishlistTitleByTokenHash(
  store: WishlistStore,
  input: { tokenHash: string; title: string; now?: Date },
): Promise<{ wishlist: OwnerWishlistProjection }> {
  const result = await store.updateOwnWishlistTitle({
    tokenHash: input.tokenHash,
    title: input.title,
    now: input.now ?? new Date(),
  });

  switch (result.status) {
    case 'invalid_token':
      throw invalidTokenError();
    case 'group_not_editable':
      throw groupNotEditableError();
    case 'ok':
      return { wishlist: result.wishlist };
  }
}

export async function addWishlistItemByTokenHash(
  store: WishlistStore,
  input: {
    tokenHash: string;
    title: string;
    url?: string | null;
    priceMinor?: number | null;
    notes?: string | null;
    now?: Date;
  },
): Promise<{ wishlist: OwnerWishlistProjection; item: OwnerWishlistItemProjection }> {
  const result = await store.addWishlistItem({
    tokenHash: input.tokenHash,
    title: input.title,
    url: input.url,
    priceMinor: input.priceMinor,
    notes: input.notes,
    now: input.now ?? new Date(),
  });

  switch (result.status) {
    case 'invalid_token':
      throw invalidTokenError();
    case 'group_not_editable':
      throw groupNotEditableError();
    case 'item_limit_reached':
      throw new WishlistServiceError(
        'WISHLIST_ITEM_LIMIT_REACHED',
        409,
        'Your wish list has reached the maximum of 50 items.',
      );
    case 'ok':
      return { wishlist: result.wishlist, item: result.item };
  }
}

export async function updateWishlistItemByTokenHash(
  store: WishlistStore,
  input: {
    tokenHash: string;
    itemId: string;
    title?: string;
    url?: string | null;
    priceMinor?: number | null;
    notes?: string | null;
    now?: Date;
  },
): Promise<{ wishlist: OwnerWishlistProjection; item: OwnerWishlistItemProjection }> {
  const result = await store.updateWishlistItem({
    tokenHash: input.tokenHash,
    itemId: input.itemId,
    title: input.title,
    url: input.url,
    priceMinor: input.priceMinor,
    notes: input.notes,
    now: input.now ?? new Date(),
  });

  switch (result.status) {
    case 'invalid_token':
      throw invalidTokenError();
    case 'group_not_editable':
      throw groupNotEditableError();
    case 'item_not_found':
      throw new WishlistServiceError(
        'WISHLIST_ITEM_NOT_FOUND',
        404,
        'Wish list item was not found.',
      );
    case 'ok':
      return { wishlist: result.wishlist, item: result.item };
  }
}

export async function deleteWishlistItemByTokenHash(
  store: WishlistStore,
  input: {
    tokenHash: string;
    itemId: string;
    now?: Date;
  },
): Promise<{ wishlist: OwnerWishlistProjection }> {
  const result = await store.deleteWishlistItem({
    tokenHash: input.tokenHash,
    itemId: input.itemId,
    now: input.now ?? new Date(),
  });

  switch (result.status) {
    case 'invalid_token':
      throw invalidTokenError();
    case 'group_not_editable':
      throw groupNotEditableError();
    case 'item_not_found':
      throw new WishlistServiceError(
        'WISHLIST_ITEM_NOT_FOUND',
        404,
        'Wish list item was not found.',
      );
    case 'ok':
      return { wishlist: result.wishlist };
  }
}

export async function getRecipientWishlistByTokenHash(
  store: WishlistStore,
  input: {
    tokenHash: string;
    recipientParticipantId?: string;
    now?: Date;
  },
): Promise<{ wishlist: GiverWishlistProjection }> {
  const result = await store.getRecipientWishlist({
    tokenHash: input.tokenHash,
    recipientParticipantId: input.recipientParticipantId,
    now: input.now ?? new Date(),
  });

  switch (result.status) {
    case 'invalid_token':
      throw invalidTokenError();
    case 'invitation_not_accepted':
      throw new WishlistServiceError(
        'INVITATION_NOT_ACCEPTED',
        409,
        'Please accept your invitation before viewing another participant’s wish list.',
      );
    case 'group_not_drawn':
      throw new WishlistServiceError(
        'GROUP_NOT_DRAWN',
        409,
        'The Secret Santa draw has not been completed yet.',
      );
    case 'participant_not_in_draw':
      throw new WishlistServiceError(
        'PARTICIPANT_NOT_IN_DRAW',
        403,
        'You are not included in the Secret Santa draw for this group.',
      );
    case 'assignment_not_found':
      throw new WishlistServiceError(
        'ASSIGNMENT_NOT_FOUND',
        409,
        'No active assignment was found for your invitation.',
      );
    case 'recipient_required':
      throw new WishlistServiceError(
        'RECIPIENT_REQUIRED',
        400,
        'Select a participant whose wish list you would like to view.',
      );
    case 'forbidden_recipient':
      throw new WishlistServiceError(
        'FORBIDDEN_RECIPIENT',
        403,
        'You are not authorised to view that participant’s wish list.',
      );
    case 'ok':
      return { wishlist: result.wishlist };
  }
}

export async function listWishlistPeersByTokenHash(
  store: WishlistStore,
  input: { tokenHash: string; now?: Date },
): Promise<{ peers: WishlistPeerSummary[] }> {
  const result = await store.listWishlistPeers({
    tokenHash: input.tokenHash,
    now: input.now ?? new Date(),
  });

  switch (result.status) {
    case 'invalid_token':
      throw invalidTokenError();
    case 'invitation_not_accepted':
      throw new WishlistServiceError(
        'INVITATION_NOT_ACCEPTED',
        409,
        'Please accept your invitation before browsing other participants’ wish lists.',
      );
    case 'unsupported_group_mode':
      throw new WishlistServiceError(
        'UNSUPPORTED_GROUP_MODE',
        409,
        'Browsing all participant wish lists is only available for wish-list-only groups.',
      );
    case 'ok':
      return { peers: result.peers };
  }
}
