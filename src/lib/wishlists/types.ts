import type {
  GiverWishlistProjection,
  OwnerWishlistItemProjection,
  OwnerWishlistProjection,
} from '@/lib/validation/schemas';

export interface WishlistPeerSummary {
  id: string;
  name: string;
}

export type GetOwnWishlistStoreResult =
  | { status: 'invalid_token' }
  | {
      status: 'ok';
      wishlist: OwnerWishlistProjection;
    };

export type UpdateOwnWishlistStoreResult =
  | { status: 'invalid_token' }
  | { status: 'group_not_editable' }
  | {
      status: 'ok';
      wishlist: OwnerWishlistProjection;
    };

export type AddWishlistItemStoreResult =
  | { status: 'invalid_token' }
  | { status: 'group_not_editable' }
  | { status: 'item_limit_reached' }
  | {
      status: 'ok';
      wishlist: OwnerWishlistProjection;
      item: OwnerWishlistItemProjection;
    };

export type UpdateWishlistItemStoreResult =
  | { status: 'invalid_token' }
  | { status: 'group_not_editable' }
  | { status: 'item_not_found' }
  | {
      status: 'ok';
      wishlist: OwnerWishlistProjection;
      item: OwnerWishlistItemProjection;
    };

export type DeleteWishlistItemStoreResult =
  | { status: 'invalid_token' }
  | { status: 'group_not_editable' }
  | { status: 'item_not_found' }
  | {
      status: 'ok';
      wishlist: OwnerWishlistProjection;
    };

export type GetRecipientWishlistStoreResult =
  | { status: 'invalid_token' }
  | { status: 'invitation_not_accepted' }
  | { status: 'group_not_drawn' }
  | { status: 'participant_not_in_draw' }
  | { status: 'assignment_not_found' }
  | { status: 'recipient_required' }
  | { status: 'forbidden_recipient' }
  | {
      status: 'ok';
      wishlist: GiverWishlistProjection;
    };

export type ListWishlistPeersStoreResult =
  | { status: 'invalid_token' }
  | { status: 'invitation_not_accepted' }
  | { status: 'unsupported_group_mode' }
  | {
      status: 'ok';
      peers: WishlistPeerSummary[];
    };

export interface WishlistStore {
  getOwnWishlist(input: { tokenHash: string; now: Date }): Promise<GetOwnWishlistStoreResult>;
  updateOwnWishlistTitle(input: {
    tokenHash: string;
    title: string;
    now: Date;
  }): Promise<UpdateOwnWishlistStoreResult>;
  addWishlistItem(input: {
    tokenHash: string;
    title: string;
    url?: string | null;
    priceMinor?: number | null;
    notes?: string | null;
    now: Date;
  }): Promise<AddWishlistItemStoreResult>;
  updateWishlistItem(input: {
    tokenHash: string;
    itemId: string;
    title?: string;
    url?: string | null;
    priceMinor?: number | null;
    notes?: string | null;
    now: Date;
  }): Promise<UpdateWishlistItemStoreResult>;
  deleteWishlistItem(input: {
    tokenHash: string;
    itemId: string;
    now: Date;
  }): Promise<DeleteWishlistItemStoreResult>;
  getRecipientWishlist(input: {
    tokenHash: string;
    recipientParticipantId?: string;
    now: Date;
  }): Promise<GetRecipientWishlistStoreResult>;
  listWishlistPeers(input: { tokenHash: string; now: Date }): Promise<ListWishlistPeersStoreResult>;
}

export type WishlistServiceErrorCode =
  | 'INVALID_INVITATION_TOKEN'
  | 'GROUP_NOT_EDITABLE'
  | 'WISHLIST_ITEM_LIMIT_REACHED'
  | 'WISHLIST_ITEM_NOT_FOUND'
  | 'INVITATION_NOT_ACCEPTED'
  | 'GROUP_NOT_DRAWN'
  | 'PARTICIPANT_NOT_IN_DRAW'
  | 'ASSIGNMENT_NOT_FOUND'
  | 'RECIPIENT_REQUIRED'
  | 'FORBIDDEN_RECIPIENT'
  | 'UNSUPPORTED_GROUP_MODE';

export class WishlistServiceError extends Error {
  readonly code: WishlistServiceErrorCode;
  readonly httpStatus: number;

  constructor(code: WishlistServiceErrorCode, httpStatus: number, message: string) {
    super(message);
    this.name = 'WishlistServiceError';
    this.code = code;
    this.httpStatus = httpStatus;
  }
}
