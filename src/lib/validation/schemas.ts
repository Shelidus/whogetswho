import { z } from 'zod';
import {
  EXCLUSION_DIRECTIONS,
  canonicalizeExclusionRules,
  expandExclusionRules,
  reconstructExclusionRules,
  validateExclusionRules,
} from './exclusions';

// ---------------------------------------------------------------------------
// Canonical domain constants aligned with approved research and wizard rules
// ---------------------------------------------------------------------------
export const MIN_GROUP_SIZE = 3;
export const MAX_GROUP_SIZE = 500;
export const MIN_SIZE_FOR_EXCLUSIONS = 4;
export const MAX_EXCLUSION_RULES = 5000;
export const PARTICIPANT_NAME_MAX_LENGTH = 32;
export const GROUP_NAME_MAX_LENGTH = 64;
export const MESSAGE_MAX_LENGTH = 2048;
export const WISHLIST_TITLE_MAX_LENGTH = 80;
export const WISHLIST_ITEM_TITLE_MAX_LENGTH = 160;
export const WISHLIST_ITEM_NOTES_MAX_LENGTH = 500;
export const MAX_WISHLIST_ITEMS_PER_LIST = 50;
export const OTP_LENGTH = 6;
/** Wishlist item price cap (₹5,00,000 in paise); group budgets use the lower cap below. */
export const MAX_BUDGET_MINOR = 50_000_000;
export const MAX_GROUP_BUDGET_MINOR = 5_000_000; // ₹50,000 in paise, per researched group budget tiers

export const GROUP_TYPES = ['draw', 'wishlist_only'] as const;
export const GROUP_STATUSES = ['draft', 'open', 'drawn', 'archived'] as const;
/**
 * Supported API/domain exclusion modes. The database enum retains
 * `previous_draw` for forward compatibility, but no Phase 5C workflow supports
 * it and API schemas reject it.
 */
export const EXCLUDE_MODES = ['none', 'manual'] as const;
export const UNSUPPORTED_EXCLUDE_MODES = ['previous_draw'] as const;
export const OTP_PURPOSES = ['signin', 'create_group'] as const;
export const INVITE_STATUSES = ['pending', 'joined', 'opened_reveal'] as const;

/** The 11 researched occasion presets, in wizard display order. */
export const OCCASION_PRESETS = [
  'Secret Santa',
  'Christmas',
  "New Year's Eve",
  'Diwali',
  "World Children's Day",
  "Valentine's Day",
  'Raksha Bandhan',
  'Eid',
  "Mother's Day",
  "Father's Day",
  'Other',
] as const;
export type OccasionPreset = (typeof OCCASION_PRESETS)[number];

export function isOccasionPreset(value: string): value is OccasionPreset {
  return (OCCASION_PRESETS as readonly string[]).includes(value);
}

export {
  EXCLUSION_DIRECTIONS,
  canonicalizeExclusionRules,
  expandExclusionRules,
  reconstructExclusionRules,
  validateExclusionRules,
};
export type {
  ExclusionDirection,
  ExclusionIssue,
  ExclusionRule,
  DirectedExclusionRow,
} from './exclusions';

// ---------------------------------------------------------------------------
// Primitive Validators
// ---------------------------------------------------------------------------
export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(1, 'Enter an email address.')
  .max(320, 'Email address must be 320 characters or fewer.')
  .email('Enter a valid email address.')
  .refine((val) => {
    const local = val.split('@')[0] ?? '';
    return local.length > 0 && local.length <= 64;
  }, 'Enter a valid email address.');

export const otpCodeSchema = z
  .string()
  .trim()
  .regex(/^\d{6}$/, 'Enter the 6-digit verification code.');

export const uuidSchema = z.string().uuid('Invalid identifier.');

export const capabilityTokenSchema = z
  .string()
  .trim()
  .min(32, 'Invalid token.')
  .max(128, 'Invalid token.')
  .regex(/^[A-Za-z0-9_-]+$/, 'Invalid token format.');

export const participantNameSchema = z
  .string()
  .trim()
  .min(1, 'Enter a name.')
  .max(
    PARTICIPANT_NAME_MAX_LENGTH,
    `Name must be ${PARTICIPANT_NAME_MAX_LENGTH} characters or fewer.`,
  );

/** Participant-facing display-name schema; aliases the canonical 32-char rule. */
export const displayNameSchema = participantNameSchema;

export const groupNameSchema = z
  .string()
  .trim()
  .min(1, 'Enter a celebration name')
  .max(
    GROUP_NAME_MAX_LENGTH,
    `Celebration name must be ${GROUP_NAME_MAX_LENGTH} characters or fewer.`,
  );

export const occasionSchema = z
  .string()
  .trim()
  .min(1, 'Choose an occasion for your celebration.')
  .refine(isOccasionPreset, 'Choose an occasion for your celebration.');

export const safeHttpUrlSchema = z
  .string()
  .trim()
  .max(2048, 'URL is too long.')
  .refine((raw) => {
    try {
      const parsed = new URL(raw);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }, 'URL must start with http:// or https://.');

export const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must use YYYY-MM-DD format.');

export function isRealCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export const calendarDateSchema = isoDateSchema.refine(
  isRealCalendarDate,
  'Enter a real calendar date.',
);

/**
 * Canonical event-date contract. The wizard requires a real non-null calendar
 * date; metadata APIs accept `null`/omitted for backward compatibility but
 * reject non-date or impossible values.
 */
export const eventDateSchema = z
  .string({ error: 'Choose a date.' })
  .refine(isRealCalendarDate, 'Choose a date.');

export const groupBudgetSchema = z
  .number({ error: 'Enter a valid gift amount.' })
  .int('Enter a valid gift amount.')
  .min(0, 'Enter a valid gift amount.')
  .max(MAX_GROUP_BUDGET_MINOR, 'Gift amount must be between ₹0 and ₹50,000.');

export const invitationMessageSchema = z
  .string()
  .trim()
  .min(1, 'Write a message.')
  .max(
    MESSAGE_MAX_LENGTH,
    `Message must be ${MESSAGE_MAX_LENGTH.toLocaleString('en-US')} characters or fewer.`,
  );

export const currencyCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, 'Currency must be a 3-letter ISO code.');

export const excludeModeSchema = z.enum(EXCLUDE_MODES);

export function getParticipantNameKey(name: string): string {
  return name.trim().normalize('NFC').toLowerCase();
}

/**
 * Returns the first-seen trimmed display spelling for each duplicate
 * (case-insensitive, trimmed) participant name.
 */
export function findDuplicateParticipantNames(names: readonly string[]): string[] {
  const counts = new Map<string, { display: string; count: number }>();
  for (const name of names) {
    const display = name.trim();
    if (!display) continue;
    const key = getParticipantNameKey(display);
    const existing = counts.get(key);
    if (existing) existing.count += 1;
    else counts.set(key, { display, count: 1 });
  }
  return [...counts.values()].filter((entry) => entry.count > 1).map((entry) => entry.display);
}

// ---------------------------------------------------------------------------
// User & Auth Schemas
// ---------------------------------------------------------------------------
export const userSchema = z.object({
  id: uuidSchema,
  email: emailSchema,
  displayName: z.string().max(80).nullable(),
  createdAt: z.string().datetime(),
});

export const otpPurposeSchema = z.enum(OTP_PURPOSES);

export const otpRequestSchema = z.object({
  email: emailSchema,
  purpose: otpPurposeSchema.default('signin'),
});

export const otpVerifySchema = z.object({
  email: emailSchema,
  code: otpCodeSchema,
  purpose: otpPurposeSchema.default('signin'),
});

// ---------------------------------------------------------------------------
// Participant & Invitation Schemas
// ---------------------------------------------------------------------------
export const participantInputSchema = z.object({
  clientId: z.string().trim().min(1).max(64).optional(),
  name: displayNameSchema,
  email: emailSchema.nullable().optional(),
  participatesInDraw: z.boolean().default(true),
  isOrganiser: z.boolean().default(false),
});

export const participantCreateSchema = z
  .object({
    name: displayNameSchema,
    email: emailSchema.nullable().optional(),
    participatesInDraw: z.boolean().default(true),
  })
  .strict();

export const participantUpdateSchema = z
  .object({
    name: displayNameSchema.optional(),
    email: emailSchema.nullable().optional(),
    participatesInDraw: z.boolean().optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'Provide at least one field to update.',
  });

export const inviteJoinSchema = z.object({
  name: displayNameSchema,
  email: emailSchema.nullable().optional(),
});

export const invitationTokenParamSchema = z.object({
  token: capabilityTokenSchema,
});

/** Invitation tokens are accepted only in POST JSON bodies, never in paths/queries. */
export const invitationTokenBodySchema = z
  .object({
    token: capabilityTokenSchema,
  })
  .strict();

/** Strict empty body for rotate-then-send invitation delivery. */
export const participantSendInviteSchema = z.object({}).strict();

// ---------------------------------------------------------------------------
// Exclusion & Group Schemas
// ---------------------------------------------------------------------------
export const exclusionRuleSchema = z
  .object({
    giverId: z.string().trim().min(1).max(64),
    excludedId: z.string().trim().min(1).max(64),
    direction: z.enum(EXCLUSION_DIRECTIONS).default('mutual'),
  })
  .strict()
  .refine((rule) => rule.giverId !== rule.excludedId, {
    message: 'A participant cannot exclude themselves.',
  });

export const validateExclusionsSchema = z
  .object({
    participantIds: z
      .array(z.string().trim().min(1).max(64))
      .min(MIN_GROUP_SIZE)
      .max(MAX_GROUP_SIZE),
    exclusions: z
      .array(exclusionRuleSchema)
      .max(MAX_EXCLUSION_RULES, `A request can include at most ${MAX_EXCLUSION_RULES} rules.`)
      .default([]),
  })
  .strict()
  .superRefine((data, ctx) => {
    const seenParticipants = new Set<string>();
    data.participantIds.forEach((participantId, index) => {
      if (seenParticipants.has(participantId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['participantIds', index],
          message: 'Duplicate participant ID.',
        });
      }
      seenParticipants.add(participantId);
    });

    if (data.exclusions.length > 0 && data.participantIds.length < MIN_SIZE_FOR_EXCLUSIONS) {
      ctx.addIssue({
        code: 'custom',
        path: ['exclusions'],
        message: `Exclusions require at least ${MIN_SIZE_FOR_EXCLUSIONS} active drawing participants.`,
      });
    }

    data.exclusions.forEach((rule, index) => {
      if (!seenParticipants.has(rule.giverId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['exclusions', index, 'giverId'],
          message: 'Exclusion references a participant not in participantIds.',
        });
      }
      if (!seenParticipants.has(rule.excludedId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['exclusions', index, 'excludedId'],
          message: 'Exclusion references a participant not in participantIds.',
        });
      }
    });

    for (const issue of validateExclusionRules(data.exclusions)) {
      ctx.addIssue({
        code: 'custom',
        path: issue.ruleIndex !== undefined ? ['exclusions', issue.ruleIndex] : ['exclusions'],
        message: issue.message,
      });
    }
  });

export const updateExclusionsSchema = z
  .object({
    excludeMode: excludeModeSchema,
    rules: z
      .array(exclusionRuleSchema)
      .max(MAX_EXCLUSION_RULES, `A request can include at most ${MAX_EXCLUSION_RULES} rules.`)
      .default([]),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.excludeMode === 'none' && data.rules.length > 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['rules'],
        message: 'Exclusions must be empty when excludeMode is none.',
      });
    }
    for (const issue of validateExclusionRules(data.rules)) {
      ctx.addIssue({
        code: 'custom',
        path: issue.ruleIndex !== undefined ? ['rules', issue.ruleIndex] : ['rules'],
        message: issue.message,
      });
    }
  });

export const groupCreateSchema = z
  .object({
    type: z.enum(GROUP_TYPES).default('draw'),
    title: groupNameSchema,
    occasion: occasionSchema,
    eventDate: eventDateSchema.nullable().optional(),
    budgetMinor: groupBudgetSchema.nullable().optional(),
    currency: currencyCodeSchema.default('INR'),
    message: invitationMessageSchema.nullable().optional(),
    excludeMode: excludeModeSchema.default('none'),
    participants: z.array(participantInputSchema).min(MIN_GROUP_SIZE).max(MAX_GROUP_SIZE),
    exclusions: z.array(exclusionRuleSchema).default([]),
  })
  .superRefine((group, ctx) => {
    const seenNames = new Set<string>();
    group.participants.forEach((participant, index) => {
      const key = getParticipantNameKey(participant.name);
      if (seenNames.has(key)) {
        ctx.addIssue({
          code: 'custom',
          path: ['participants', index, 'name'],
          message: 'Participant names must be unique.',
        });
      }
      seenNames.add(key);
    });

    for (const issue of validateExclusionRules(group.exclusions)) {
      ctx.addIssue({
        code: 'custom',
        path: issue.ruleIndex !== undefined ? ['exclusions', issue.ruleIndex] : ['exclusions'],
        message: issue.message,
      });
    }

    if (group.type === 'wishlist_only') {
      if (group.excludeMode !== 'none') {
        ctx.addIssue({
          code: 'custom',
          path: ['excludeMode'],
          message: 'Wish-list-only groups do not use draw exclusions.',
        });
      }
      if (group.exclusions.length > 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['exclusions'],
          message: 'Wish-list-only groups do not support exclusions.',
        });
      }
      return;
    }

    const activeDrawers = group.participants.filter((p) => p.participatesInDraw);
    if (activeDrawers.length < MIN_GROUP_SIZE) {
      ctx.addIssue({
        code: 'custom',
        path: ['participants'],
        message: `At least ${MIN_GROUP_SIZE} participants must participate in the draw.`,
      });
    }
    if (group.exclusions.length > 0 && activeDrawers.length < MIN_SIZE_FOR_EXCLUSIONS) {
      ctx.addIssue({
        code: 'custom',
        path: ['exclusions'],
        message: `Exclusions require at least ${MIN_SIZE_FOR_EXCLUSIONS} active drawing participants.`,
      });
    }
  });

export const groupUpdateSchema = z
  .object({
    title: groupNameSchema.optional(),
    occasion: occasionSchema.optional(),
    eventDate: eventDateSchema.nullable().optional(),
    budgetMinor: groupBudgetSchema.nullable().optional(),
    currency: currencyCodeSchema.optional(),
    message: invitationMessageSchema.nullable().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'Provide at least one field to update.',
  });

/** Metadata-only creation; participants and exclusions are separate future APIs. */
export const managedGroupCreateSchema = z
  .object({
    type: z.enum(GROUP_TYPES).default('draw'),
    title: groupNameSchema,
    occasion: occasionSchema,
    eventDate: eventDateSchema.nullable().optional(),
    budgetMinor: groupBudgetSchema.nullable().optional(),
    currency: currencyCodeSchema.default('INR'),
    description: invitationMessageSchema.nullable().optional(),
    excludeMode: excludeModeSchema.default('none'),
  })
  .strict()
  .superRefine((group, ctx) => {
    if (group.type === 'wishlist_only' && group.excludeMode !== 'none') {
      ctx.addIssue({
        code: 'custom',
        path: ['excludeMode'],
        message: 'Wish-list-only groups do not use draw exclusions.',
      });
    }
  });

export const managedGroupUpdateSchema = z
  .object({
    title: groupNameSchema.optional(),
    occasion: occasionSchema.optional(),
    eventDate: eventDateSchema.nullable().optional(),
    budgetMinor: groupBudgetSchema.nullable().optional(),
    currency: currencyCodeSchema.optional(),
    description: invitationMessageSchema.nullable().optional(),
    excludeMode: excludeModeSchema.optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'Provide at least one field to update.',
  });

/**
 * Wizard completion request contract. Unlike the metadata-only group schema,
 * the wizard supplies a complete roster, exclusions and all required metadata
 * in one strict payload; the server derives organiser identity and tokens.
 */
export const exclusionDirectionSchema = z.enum(EXCLUSION_DIRECTIONS);

export const groupCompletionParticipantSchema = z
  .object({
    clientId: z
      .string()
      .trim()
      .min(1, 'Participant local ID is required.')
      .max(64, 'Participant local ID is too long.'),
    name: displayNameSchema,
    email: emailSchema.nullable().optional(),
    participatesInDraw: z.boolean({
      error: 'Choose whether this participant is drawing a name.',
    }),
    isOrganiser: z.boolean({ error: 'Choose whether this participant is the organiser.' }),
  })
  .strict();

export const groupCompletionSchema = z
  .object({
    type: z.enum(GROUP_TYPES),
    title: groupNameSchema,
    occasion: occasionSchema,
    eventDate: eventDateSchema,
    budgetMinor: groupBudgetSchema,
    currency: currencyCodeSchema.default('INR'),
    description: invitationMessageSchema,
    excludeMode: excludeModeSchema,
    exclusionDirection: exclusionDirectionSchema,
    participants: z
      .array(groupCompletionParticipantSchema)
      .min(MIN_GROUP_SIZE, `Add at least ${MIN_GROUP_SIZE} named participants.`)
      .max(MAX_GROUP_SIZE, `A group can have at most ${MAX_GROUP_SIZE} participants.`),
    exclusions: z
      .array(exclusionRuleSchema)
      .max(MAX_EXCLUSION_RULES, `A request can include at most ${MAX_EXCLUSION_RULES} rules.`)
      .default([]),
  })
  .strict()
  .superRefine((data, ctx) => {
    const seenClientIds = new Set<string>();
    const seenNames = new Set<string>();
    let organiserCount = 0;

    data.participants.forEach((participant, index) => {
      if (seenClientIds.has(participant.clientId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['participants', index, 'clientId'],
          message: 'Participant local IDs must be unique.',
        });
      }
      seenClientIds.add(participant.clientId);

      if (participant.isOrganiser) organiserCount += 1;

      if (participant.isOrganiser && participant.email !== undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['participants', index, 'email'],
          message: 'Organiser email is derived from the verified session.',
        });
      }

      const key = getParticipantNameKey(participant.name);
      if (seenNames.has(key)) {
        ctx.addIssue({
          code: 'custom',
          path: ['participants', index, 'name'],
          message: 'Participant names must be unique.',
        });
      }
      seenNames.add(key);
    });

    if (organiserCount !== 1) {
      ctx.addIssue({
        code: 'custom',
        path: ['participants'],
        message: 'Exactly one participant must be marked as the organiser.',
      });
    }

    if (data.type === 'wishlist_only') {
      if (data.excludeMode !== 'none') {
        ctx.addIssue({
          code: 'custom',
          path: ['excludeMode'],
          message: 'Wish-list-only groups do not use draw exclusions.',
        });
      }
      if (data.exclusions.length > 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['exclusions'],
          message: 'Wish-list-only groups do not support exclusions.',
        });
      }
      return;
    }

    const activeIds = new Set(
      data.participants
        .filter((participant) => participant.participatesInDraw)
        .map((participant) => participant.clientId),
    );
    if (activeIds.size < MIN_GROUP_SIZE) {
      ctx.addIssue({
        code: 'custom',
        path: ['participants'],
        message: `At least ${MIN_GROUP_SIZE} participants must participate in the draw.`,
      });
    }
    if (data.excludeMode === 'none' && data.exclusions.length > 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['exclusions'],
        message: 'Exclusions must be empty when excludeMode is none.',
      });
    }
    if (data.exclusions.length > 0 && activeIds.size < MIN_SIZE_FOR_EXCLUSIONS) {
      ctx.addIssue({
        code: 'custom',
        path: ['exclusions'],
        message: `Exclusions require at least ${MIN_SIZE_FOR_EXCLUSIONS} active drawing participants.`,
      });
    }

    data.exclusions.forEach((rule, index) => {
      if (!activeIds.has(rule.giverId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['exclusions', index, 'giverId'],
          message: 'Exclusion references a participant who is not an active drawing participant.',
        });
      }
      if (!activeIds.has(rule.excludedId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['exclusions', index, 'excludedId'],
          message: 'Exclusion references a participant who is not an active drawing participant.',
        });
      }
    });

    for (const issue of validateExclusionRules(data.exclusions)) {
      ctx.addIssue({
        code: 'custom',
        path: issue.ruleIndex !== undefined ? ['exclusions', issue.ruleIndex] : ['exclusions'],
        message: issue.message,
      });
    }
  });

export type GroupCompletionInput = z.infer<typeof groupCompletionSchema>;

// ---------------------------------------------------------------------------
// Draw & Redraw Schemas
// ---------------------------------------------------------------------------
export const groupDrawSchema = z.object({}).strict();

export const groupRedrawSchema = z
  .object({
    confirmReset: z.literal(true, { error: 'Please confirm the redraw reset.' }),
  })
  .strict();

// ---------------------------------------------------------------------------
// Phase 5D: Reveal, Wishlist & Anonymous Gift Reservation Schemas
// ---------------------------------------------------------------------------
export const assignmentRevealSchema = invitationTokenBodySchema;

export const wishlistTitleSchema = z
  .string()
  .trim()
  .min(1, 'Enter a wish list title.')
  .max(
    WISHLIST_TITLE_MAX_LENGTH,
    `Wish list title must be ${WISHLIST_TITLE_MAX_LENGTH} characters or fewer.`,
  );

export const wishlistUpdateSchema = z
  .object({
    token: capabilityTokenSchema,
    title: wishlistTitleSchema,
  })
  .strict();

export const wishlistItemInputSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(1, 'Enter a gift idea.')
      .max(
        WISHLIST_ITEM_TITLE_MAX_LENGTH,
        `Gift idea must be ${WISHLIST_ITEM_TITLE_MAX_LENGTH} characters or fewer.`,
      ),
    url: safeHttpUrlSchema.nullable().optional(),
    priceMinor: z.number().int().min(0).max(MAX_BUDGET_MINOR).nullable().optional(),
    notes: z
      .string()
      .trim()
      .max(
        WISHLIST_ITEM_NOTES_MAX_LENGTH,
        `Notes must be ${WISHLIST_ITEM_NOTES_MAX_LENGTH} characters or fewer.`,
      )
      .nullable()
      .optional(),
  })
  .strict();

export const wishlistItemCreateSchema = wishlistItemInputSchema
  .extend({
    token: capabilityTokenSchema,
  })
  .strict();

export const wishlistItemUpdateSchema = z
  .object({
    token: capabilityTokenSchema,
    itemId: uuidSchema,
    title: wishlistItemInputSchema.shape.title.optional(),
    url: wishlistItemInputSchema.shape.url,
    priceMinor: wishlistItemInputSchema.shape.priceMinor,
    notes: wishlistItemInputSchema.shape.notes,
  })
  .strict()
  .refine(
    (data) =>
      data.title !== undefined ||
      data.url !== undefined ||
      data.priceMinor !== undefined ||
      data.notes !== undefined,
    { message: 'Provide at least one field to update.' },
  );

export const wishlistItemDeleteSchema = z
  .object({
    token: capabilityTokenSchema,
    itemId: uuidSchema,
  })
  .strict();

export const wishlistRecipientViewSchema = z
  .object({
    token: capabilityTokenSchema,
    /** Required for `wishlist_only` groups to select another participant; omitted for `draw` groups. */
    recipientParticipantId: uuidSchema.optional(),
  })
  .strict();

export const giftReservationCreateSchema = z
  .object({
    token: capabilityTokenSchema,
    itemId: uuidSchema,
  })
  .strict();

export const giftReservationDeleteSchema = z
  .object({
    token: capabilityTokenSchema,
    itemId: uuidSchema,
  })
  .strict();

/**
 * Safe owner-facing wishlist item projection.
 * Privacy invariant: NEVER includes `isReserved`, `reservedByMe`, or `reservedByParticipantId`.
 */
export const ownerWishlistItemProjectionSchema = z
  .object({
    id: uuidSchema,
    title: z.string(),
    url: safeHttpUrlSchema.nullable(),
    priceMinor: z.number().int().min(0).nullable(),
    notes: z.string().nullable(),
    sortOrder: z.number().int().min(0),
    createdAt: z.string().datetime(),
  })
  .strict();

export const ownerWishlistProjectionSchema = z
  .object({
    id: uuidSchema,
    title: z.string(),
    updatedAt: z.string().datetime(),
    items: z.array(ownerWishlistItemProjectionSchema),
  })
  .strict();

/**
 * Safe giver-facing wishlist item projection.
 * Privacy invariant: exposes only `isReserved` and `reservedByMe` booleans;
 * NEVER exposes `reservedByParticipantId`.
 */
export const giverWishlistItemProjectionSchema = ownerWishlistItemProjectionSchema
  .extend({
    isReserved: z.boolean(),
    reservedByMe: z.boolean(),
  })
  .strict();

export const giverWishlistProjectionSchema = z
  .object({
    participantId: uuidSchema,
    participantName: z.string(),
    title: z.string(),
    updatedAt: z.string().datetime(),
    items: z.array(giverWishlistItemProjectionSchema),
  })
  .strict();

export const assignmentRevealResponseSchema = z
  .object({
    revealedAt: z.string().datetime(),
    recipient: z
      .object({
        id: uuidSchema,
        name: z.string(),
        wishlist: giverWishlistProjectionSchema,
      })
      .strict(),
    reelNames: z.array(z.string()).optional(),
  })
  .strict();

export type AssignmentRevealInput = z.infer<typeof assignmentRevealSchema>;
export type WishlistUpdateInput = z.infer<typeof wishlistUpdateSchema>;
export type WishlistItemInput = z.infer<typeof wishlistItemInputSchema>;
export type WishlistItemCreateInput = z.infer<typeof wishlistItemCreateSchema>;
export type WishlistItemUpdateInput = z.infer<typeof wishlistItemUpdateSchema>;
export type WishlistItemDeleteInput = z.infer<typeof wishlistItemDeleteSchema>;
export type WishlistRecipientViewInput = z.infer<typeof wishlistRecipientViewSchema>;
export type GiftReservationCreateInput = z.infer<typeof giftReservationCreateSchema>;
export type GiftReservationDeleteInput = z.infer<typeof giftReservationDeleteSchema>;
export type OwnerWishlistItemProjection = z.infer<typeof ownerWishlistItemProjectionSchema>;
export type OwnerWishlistProjection = z.infer<typeof ownerWishlistProjectionSchema>;
export type GiverWishlistItemProjection = z.infer<typeof giverWishlistItemProjectionSchema>;
export type GiverWishlistProjection = z.infer<typeof giverWishlistProjectionSchema>;
export type AssignmentRevealResponse = z.infer<typeof assignmentRevealResponseSchema>;

// ---------------------------------------------------------------------------
// Standard API Error Envelope
// ---------------------------------------------------------------------------
export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    fieldErrors?: Record<string, string[]>;
  };
}

export function zodFieldErrors(error: z.ZodError): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = issue.path.length > 0 ? issue.path.join('.') : '_root';
    if (!out[key]) out[key] = [];
    out[key]!.push(issue.message);
  }
  return out;
}
