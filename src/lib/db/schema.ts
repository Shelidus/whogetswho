import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

// ---------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------
export const groupTypeEnum = pgEnum('group_type', ['draw', 'wishlist_only']);
export const groupStatusEnum = pgEnum('group_status', ['draft', 'open', 'drawn', 'archived']);
export const excludeModeEnum = pgEnum('exclude_mode', ['none', 'manual', 'previous_draw']);
export const exclusionSourceEnum = pgEnum('exclusion_source', ['manual', 'previous_draw']);
export const inviteStatusEnum = pgEnum('invite_status', ['pending', 'joined', 'opened_reveal']);
export const inviteDeliveryStatusEnum = pgEnum('invite_delivery_status', ['sent', 'failed']);
export const otpPurposeEnum = pgEnum('otp_purpose', ['signin', 'create_group']);
export const otpDeliveryStatusEnum = pgEnum('otp_delivery_status', ['pending', 'sent', 'failed']);

// ---------------------------------------------------------------------------
// Identity & Auth
// ---------------------------------------------------------------------------
export const users = pgTable('users', {
  id: uuid('id').defaultRandom().primaryKey(),
  email: text('email').notNull().unique(),
  displayName: text('display_name'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('sessions_user_id_idx').on(t.userId),
    index('sessions_expires_at_idx').on(t.expiresAt),
  ],
);

export const otpChallenges = pgTable(
  'otp_challenges',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    email: text('email').notNull(),
    codeHash: text('code_hash').notNull(),
    purpose: otpPurposeEnum('purpose').notNull(),
    deliveryStatus: otpDeliveryStatusEnum('delivery_status').default('sent').notNull(),
    attempts: integer('attempts').default(0).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('otp_challenges_email_purpose_created_idx').on(t.email, t.purpose, t.createdAt),
    check('otp_challenges_attempts_non_negative', sql`${t.attempts} >= 0`),
  ],
);

// ---------------------------------------------------------------------------
// Groups, Participants, Exclusions & Assignments
// ---------------------------------------------------------------------------
export const groups = pgTable(
  'groups',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organiserUserId: uuid('organiser_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    type: groupTypeEnum('type').default('draw').notNull(),
    status: groupStatusEnum('status').default('open').notNull(),
    title: text('title').notNull(),
    occasion: text('occasion').notNull(),
    eventDate: date('event_date'),
    budgetMinor: integer('budget_minor'),
    currency: text('currency').default('INR').notNull(),
    message: text('message'),
    excludeMode: excludeModeEnum('exclude_mode').default('none').notNull(),
    openJoinTokenHash: text('open_join_token_hash').unique(),
    parentGroupId: uuid('parent_group_id'),
    drawnAt: timestamp('drawn_at', { withTimezone: true }),
    drawRound: integer('draw_round').default(1).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    check('groups_budget_positive', sql`${t.budgetMinor} IS NULL OR ${t.budgetMinor} >= 0`),
    check('groups_message_length', sql`${t.message} IS NULL OR char_length(${t.message}) <= 2048`),
    check('groups_draw_round_positive', sql`${t.drawRound} >= 1`),
  ],
);

export const participants = pgTable(
  'participants',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    groupId: uuid('group_id')
      .notNull()
      .references(() => groups.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    email: text('email'),
    participatesInDraw: boolean('participates_in_draw').default(true).notNull(),
    isOrganiser: boolean('is_organiser').default(false).notNull(),
    inviteTokenHash: text('invite_token_hash').notNull().unique(),
    inviteStatus: inviteStatusEnum('invite_status').default('pending').notNull(),
    revealedAt: timestamp('revealed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('participants_group_id_id_unique').on(t.groupId, t.id)],
);

/**
 * Metadata-only invitation delivery audit records.
 * Privacy invariant: NEVER store raw tokens, invite URLs, email bodies, or
 * recipient email addresses in this table.
 */
export const inviteDeliveries = pgTable(
  'invite_deliveries',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    groupId: uuid('group_id')
      .notNull()
      .references(() => groups.id, { onDelete: 'cascade' }),
    participantId: uuid('participant_id').notNull(),
    status: inviteDeliveryStatusEnum('status').notNull(),
    provider: text('provider').notNull(),
    providerMessageId: text('provider_message_id'),
    errorCode: text('error_code'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('invite_deliveries_group_participant_created_idx').on(
      t.groupId,
      t.participantId,
      t.createdAt,
    ),
    foreignKey({
      columns: [t.groupId, t.participantId],
      foreignColumns: [participants.groupId, participants.id],
      name: 'invite_deliveries_participant_same_group_fk',
    }).onDelete('cascade'),
  ],
);

export const exclusions = pgTable(
  'exclusions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    groupId: uuid('group_id')
      .notNull()
      .references(() => groups.id, { onDelete: 'cascade' }),
    giverId: uuid('giver_id').notNull(),
    excludedReceiverId: uuid('excluded_receiver_id').notNull(),
    source: exclusionSourceEnum('source').default('manual').notNull(),
  },
  (t) => [
    check('exclusions_no_self', sql`${t.giverId} <> ${t.excludedReceiverId}`),
    uniqueIndex('exclusions_unique_pair').on(t.groupId, t.giverId, t.excludedReceiverId),
    foreignKey({
      columns: [t.groupId, t.giverId],
      foreignColumns: [participants.groupId, participants.id],
      name: 'exclusions_giver_same_group_fk',
    }).onDelete('cascade'),
    foreignKey({
      columns: [t.groupId, t.excludedReceiverId],
      foreignColumns: [participants.groupId, participants.id],
      name: 'exclusions_receiver_same_group_fk',
    }).onDelete('cascade'),
  ],
);

/**
 * Secret assignments table.
 * Privacy invariant: NEVER expose rows via organiser endpoints; only return a
 * participant's own row through their verified capability invite token.
 */
export const assignments = pgTable(
  'assignments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    groupId: uuid('group_id')
      .notNull()
      .references(() => groups.id, { onDelete: 'cascade' }),
    giverId: uuid('giver_id').notNull(),
    receiverId: uuid('receiver_id').notNull(),
    drawRound: integer('draw_round').default(1).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    check('assignments_no_self', sql`${t.giverId} <> ${t.receiverId}`),
    uniqueIndex('assignments_unique_giver').on(t.groupId, t.giverId),
    uniqueIndex('assignments_unique_receiver').on(t.groupId, t.receiverId),
    foreignKey({
      columns: [t.groupId, t.giverId],
      foreignColumns: [participants.groupId, participants.id],
      name: 'assignments_giver_same_group_fk',
    }).onDelete('cascade'),
    foreignKey({
      columns: [t.groupId, t.receiverId],
      foreignColumns: [participants.groupId, participants.id],
      name: 'assignments_receiver_same_group_fk',
    }).onDelete('cascade'),
  ],
);

// ---------------------------------------------------------------------------
// Wish Lists & Anonymous Gift Reservations
// ---------------------------------------------------------------------------
export const wishlists = pgTable('wishlists', {
  id: uuid('id').defaultRandom().primaryKey(),
  groupId: uuid('group_id').references(() => groups.id, { onDelete: 'cascade' }),
  participantId: uuid('participant_id')
    .unique()
    .references(() => participants.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
  title: text('title').default('My wish list').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const wishlistItems = pgTable(
  'wishlist_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    wishlistId: uuid('wishlist_id')
      .notNull()
      .references(() => wishlists.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    url: text('url'),
    priceMinor: integer('price_minor'),
    notes: text('notes'),
    sortOrder: integer('sort_order').default(0).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    check('wishlist_items_price_positive', sql`${t.priceMinor} IS NULL OR ${t.priceMinor} >= 0`),
  ],
);

export const giftReservations = pgTable('gift_reservations', {
  id: uuid('id').defaultRandom().primaryKey(),
  itemId: uuid('item_id')
    .notNull()
    .unique()
    .references(() => wishlistItems.id, { onDelete: 'cascade' }),
  reservedByParticipantId: uuid('reserved_by_participant_id')
    .notNull()
    .references(() => participants.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

// ---------------------------------------------------------------------------
// Sliding-window Rate Limits
// ---------------------------------------------------------------------------
export const rateLimits = pgTable(
  'rate_limits',
  {
    key: text('key').primaryKey(),
    count: integer('count').default(0).notNull(),
    windowResetAt: timestamp('window_reset_at', { withTimezone: true }).notNull(),
  },
  (t) => [check('rate_limits_count_non_negative', sql`${t.count} >= 0`)],
);
