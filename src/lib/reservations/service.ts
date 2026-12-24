import {
  ReservationServiceError,
  type GiftReservationStatusResult,
  type ReservationStore,
} from '@/lib/reservations/types';

function invalidTokenError(): ReservationServiceError {
  return new ReservationServiceError(
    'INVALID_INVITATION_TOKEN',
    404,
    'This invitation link is invalid or has expired.',
  );
}

function groupNotEditableError(): ReservationServiceError {
  return new ReservationServiceError(
    'GROUP_NOT_EDITABLE',
    409,
    'This group is archived and gift reservations can no longer be changed.',
  );
}

function invitationNotAcceptedError(): ReservationServiceError {
  return new ReservationServiceError(
    'INVITATION_NOT_ACCEPTED',
    409,
    'Please accept your invitation before managing gift reservations.',
  );
}

export async function reserveWishlistItemByTokenHash(
  store: ReservationStore,
  input: { tokenHash: string; itemId: string; now?: Date },
): Promise<GiftReservationStatusResult> {
  const result = await store.reserveItem({
    tokenHash: input.tokenHash,
    itemId: input.itemId,
    now: input.now ?? new Date(),
  });

  switch (result.status) {
    case 'invalid_token':
      throw invalidTokenError();
    case 'group_not_editable':
      throw groupNotEditableError();
    case 'invitation_not_accepted':
      throw invitationNotAcceptedError();
    case 'item_not_found':
      throw new ReservationServiceError(
        'WISHLIST_ITEM_NOT_FOUND',
        404,
        'Wish list item was not found.',
      );
    case 'cannot_reserve_own_wishlist':
      throw new ReservationServiceError(
        'CANNOT_RESERVE_OWN_WISHLIST',
        403,
        'You cannot reserve an item from your own wish list.',
      );
    case 'group_not_drawn':
      throw new ReservationServiceError(
        'GROUP_NOT_DRAWN',
        409,
        'The Secret Santa draw has not been completed yet.',
      );
    case 'participant_not_in_draw':
      throw new ReservationServiceError(
        'PARTICIPANT_NOT_IN_DRAW',
        403,
        'You are not included in the Secret Santa draw for this group.',
      );
    case 'assignment_not_revealed':
      throw new ReservationServiceError(
        'ASSIGNMENT_NOT_REVEALED',
        409,
        'Please reveal your Secret Santa match before reserving a gift.',
      );
    case 'forbidden_recipient':
      throw new ReservationServiceError(
        'FORBIDDEN_RECIPIENT',
        403,
        'You are not authorised to reserve gifts from that participant’s wish list.',
      );
    case 'already_reserved':
      throw new ReservationServiceError(
        'ITEM_ALREADY_RESERVED',
        409,
        'This gift item is already reserved.',
      );
    case 'reserved':
      return result.reservation;
  }
}

export async function cancelWishlistReservationByTokenHash(
  store: ReservationStore,
  input: { tokenHash: string; itemId: string; now?: Date },
): Promise<GiftReservationStatusResult> {
  const result = await store.cancelReservation({
    tokenHash: input.tokenHash,
    itemId: input.itemId,
    now: input.now ?? new Date(),
  });

  switch (result.status) {
    case 'invalid_token':
      throw invalidTokenError();
    case 'group_not_editable':
      throw groupNotEditableError();
    case 'invitation_not_accepted':
      throw invitationNotAcceptedError();
    case 'reservation_not_found':
      throw new ReservationServiceError(
        'RESERVATION_NOT_FOUND',
        404,
        'No active reservation by you was found for this item.',
      );
    case 'cancelled':
      return result.reservation;
  }
}
