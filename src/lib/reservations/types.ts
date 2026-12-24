export interface GiftReservationStatusResult {
  itemId: string;
  isReserved: boolean;
  reservedByMe: boolean;
}

export type ReserveWishlistItemStoreResult =
  | { status: 'invalid_token' }
  | { status: 'group_not_editable' }
  | { status: 'invitation_not_accepted' }
  | { status: 'item_not_found' }
  | { status: 'cannot_reserve_own_wishlist' }
  | { status: 'group_not_drawn' }
  | { status: 'participant_not_in_draw' }
  | { status: 'assignment_not_revealed' }
  | { status: 'forbidden_recipient' }
  | { status: 'already_reserved' }
  | {
      status: 'reserved';
      reservation: GiftReservationStatusResult;
    };

export type CancelWishlistReservationStoreResult =
  | { status: 'invalid_token' }
  | { status: 'group_not_editable' }
  | { status: 'invitation_not_accepted' }
  | { status: 'reservation_not_found' }
  | {
      status: 'cancelled';
      reservation: GiftReservationStatusResult;
    };

export interface ReservationStore {
  reserveItem(input: {
    tokenHash: string;
    itemId: string;
    now: Date;
  }): Promise<ReserveWishlistItemStoreResult>;
  cancelReservation(input: {
    tokenHash: string;
    itemId: string;
    now: Date;
  }): Promise<CancelWishlistReservationStoreResult>;
}

export type ReservationServiceErrorCode =
  | 'INVALID_INVITATION_TOKEN'
  | 'GROUP_NOT_EDITABLE'
  | 'INVITATION_NOT_ACCEPTED'
  | 'WISHLIST_ITEM_NOT_FOUND'
  | 'CANNOT_RESERVE_OWN_WISHLIST'
  | 'GROUP_NOT_DRAWN'
  | 'PARTICIPANT_NOT_IN_DRAW'
  | 'ASSIGNMENT_NOT_REVEALED'
  | 'FORBIDDEN_RECIPIENT'
  | 'ITEM_ALREADY_RESERVED'
  | 'RESERVATION_NOT_FOUND';

export class ReservationServiceError extends Error {
  readonly code: ReservationServiceErrorCode;
  readonly httpStatus: number;

  constructor(code: ReservationServiceErrorCode, httpStatus: number, message: string) {
    super(message);
    this.name = 'ReservationServiceError';
    this.code = code;
    this.httpStatus = httpStatus;
  }
}
