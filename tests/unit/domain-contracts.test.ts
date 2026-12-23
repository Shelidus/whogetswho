import { describe, expect, it } from 'vitest';
import {
  EXCLUDE_MODES,
  OCCASION_PRESETS,
  canonicalizeExclusionRules,
  eventDateSchema,
  expandExclusionRules,
  findDuplicateParticipantNames,
  getParticipantNameKey,
  groupCreateSchema,
  groupDrawSchema,
  groupNameSchema,
  groupRedrawSchema,
  groupUpdateSchema,
  invitationMessageSchema,
  managedGroupCreateSchema,
  managedGroupUpdateSchema,
  occasionSchema,
  participantCreateSchema,
  reconstructExclusionRules,
  updateExclusionsSchema,
  validateExclusionRules,
  validateExclusionsSchema,
  zodFieldErrors,
  type ExclusionRule,
} from '@/lib/validation/schemas';
import { ExclusionMappingError } from '@/lib/validation/exclusions';
import { WIZARD_EVENTS } from '@/lib/wizard/catalog';
import {
  WIZARD_GROUP_NAME_MAX_LENGTH,
  WIZARD_NAME_MAX_LENGTH,
  validateWizardStep,
} from '@/lib/wizard/validation';
import { createInitialWizardState } from '@/lib/wizard/state';

const baseParticipants = [{ name: 'A' }, { name: 'B' }, { name: 'C' }];
const fourParticipants = [{ name: 'A' }, { name: 'B' }, { name: 'C' }, { name: 'D' }];

describe('canonical exclusion mapping helpers', () => {
  it('expands mutual rules to two directed DB rows and one-way rules to one row', () => {
    expect(
      expandExclusionRules([{ giverId: 'p2', excludedId: 'p1', direction: 'mutual' }]),
    ).toEqual([
      { giverId: 'p1', excludedReceiverId: 'p2' },
      { giverId: 'p2', excludedReceiverId: 'p1' },
    ]);

    expect(
      expandExclusionRules([{ giverId: 'p2', excludedId: 'p1', direction: 'one_way' }]),
    ).toEqual([{ giverId: 'p2', excludedReceiverId: 'p1' }]);
  });

  it('reconstructs reciprocal rows as mutual and unpaired rows as one-way', () => {
    expect(
      reconstructExclusionRules([
        { giverId: 'p2', excludedReceiverId: 'p1' },
        { giverId: 'p1', excludedReceiverId: 'p2' },
      ]),
    ).toEqual([{ giverId: 'p1', excludedId: 'p2', direction: 'mutual' }]);

    expect(reconstructExclusionRules([{ giverId: 'p2', excludedReceiverId: 'p1' }])).toEqual([
      { giverId: 'p2', excludedId: 'p1', direction: 'one_way' },
    ]);

    // Opposite one-way rules are valid distinct edges and canonicalize after a
    // directed-row round trip to one mutual canonical pair.
    const oppositeOneWay: ExclusionRule[] = [
      { giverId: 'p1', excludedId: 'p2', direction: 'one_way' },
      { giverId: 'p2', excludedId: 'p1', direction: 'one_way' },
    ];
    expect(canonicalizeExclusionRules(oppositeOneWay)).toEqual([
      { giverId: 'p1', excludedId: 'p2', direction: 'mutual' },
    ]);
  });

  it('rejects duplicate, overlapping, and self-exclusion rules', () => {
    const reversedMutualDuplicate: ExclusionRule[] = [
      { giverId: 'p1', excludedId: 'p2', direction: 'mutual' },
      { giverId: 'p2', excludedId: 'p1', direction: 'mutual' },
    ];
    expect(validateExclusionRules(reversedMutualDuplicate)).toMatchObject([
      { code: 'DUPLICATE_RULE', ruleIndex: 1 },
    ]);
    expect(() => expandExclusionRules(reversedMutualDuplicate)).toThrow(ExclusionMappingError);

    const repeatedOneWay: ExclusionRule[] = [
      { giverId: 'p1', excludedId: 'p2', direction: 'one_way' },
      { giverId: 'p1', excludedId: 'p2', direction: 'one_way' },
    ];
    expect(validateExclusionRules(repeatedOneWay)[0]?.code).toBe('DUPLICATE_RULE');

    const overlap: ExclusionRule[] = [
      { giverId: 'p1', excludedId: 'p2', direction: 'mutual' },
      { giverId: 'p1', excludedId: 'p2', direction: 'one_way' },
    ];
    expect(validateExclusionRules(overlap)[0]?.code).toBe('OVERLAPPING_RULE');

    const selfRule: ExclusionRule[] = [{ giverId: 'p1', excludedId: 'p1', direction: 'one_way' }];
    expect(validateExclusionRules(selfRule)[0]?.code).toBe('SELF_EXCLUSION');
    expect(() => expandExclusionRules(selfRule)).toThrow(ExclusionMappingError);
  });

  it('rejects duplicate and self-exclusion directed persistence rows defensively', () => {
    expect(() =>
      reconstructExclusionRules([
        { giverId: 'p1', excludedReceiverId: 'p2' },
        { giverId: 'p1', excludedReceiverId: 'p2' },
      ]),
    ).toThrow(ExclusionMappingError);
    expect(() => reconstructExclusionRules([{ giverId: 'p1', excludedReceiverId: 'p1' }])).toThrow(
      ExclusionMappingError,
    );
  });

  it('validates participantIds membership, minimum size, and duplicate rules in the schema', () => {
    const valid = validateExclusionsSchema.safeParse({
      participantIds: ['p1', 'p2', 'p3', 'p4'],
      exclusions: [{ giverId: 'p1', excludedId: 'p2', direction: 'mutual' }],
    });
    expect(valid.success).toBe(true);

    const tooSmall = validateExclusionsSchema.safeParse({
      participantIds: ['p1', 'p2', 'p3'],
      exclusions: [{ giverId: 'p1', excludedId: 'p2' }],
    });
    expect(tooSmall.success).toBe(false);
    if (!tooSmall.success) {
      expect(zodFieldErrors(tooSmall.error).exclusions).toBeDefined();
    }

    const unknownParticipant = validateExclusionsSchema.safeParse({
      participantIds: ['p1', 'p2', 'p3', 'p4'],
      exclusions: [{ giverId: 'p1', excludedId: 'ghost' }],
    });
    expect(unknownParticipant.success).toBe(false);

    const duplicates = validateExclusionsSchema.safeParse({
      participantIds: ['p1', 'p2', 'p3', 'p4'],
      exclusions: [
        { giverId: 'p1', excludedId: 'p2', direction: 'mutual' },
        { giverId: 'p2', excludedId: 'p1', direction: 'mutual' },
      ],
    });
    expect(duplicates.success).toBe(false);

    const duplicateIds = validateExclusionsSchema.safeParse({
      participantIds: ['p1', 'p1', 'p3', 'p4'],
      exclusions: [],
    });
    expect(duplicateIds.success).toBe(false);
    if (!duplicateIds.success) {
      expect(zodFieldErrors(duplicateIds.error)['participantIds.1']).toBeDefined();
    }
  });
});

describe('shared validation contract reconciliation', () => {
  it('aligns participant/group name limits with the approved wizard rules', () => {
    expect(WIZARD_NAME_MAX_LENGTH).toBe(32);
    expect(WIZARD_GROUP_NAME_MAX_LENGTH).toBe(64);

    expect(participantCreateSchema.safeParse({ name: 'a'.repeat(32) }).success).toBe(true);
    expect(participantCreateSchema.safeParse({ name: 'a'.repeat(33) }).success).toBe(false);
    expect(groupNameSchema.safeParse('a'.repeat(64)).success).toBe(true);
    expect(groupNameSchema.safeParse('a'.repeat(65)).success).toBe(false);

    const maxGroup = managedGroupCreateSchema.safeParse({
      title: 'a'.repeat(64),
      occasion: 'Other',
    });
    expect(maxGroup.success).toBe(true);
    const tooLongGroup = managedGroupCreateSchema.safeParse({
      title: 'a'.repeat(65),
      occasion: 'Other',
    });
    expect(tooLongGroup.success).toBe(false);

    const state = createInitialWizardState();
    expect(
      validateWizardStep({ ...state, occasion: 'Other', groupName: 'g'.repeat(65) }, 3).errors
        .groupName,
    ).toContain('64 characters');
  });

  it('enforces the ₹50,000 group budget cap on all group schemas', () => {
    for (const budgetMinor of [0, 5_000_000]) {
      expect(
        managedGroupCreateSchema.safeParse({
          title: 'Team',
          occasion: 'Other',
          budgetMinor,
        }).success,
      ).toBe(true);
    }
    for (const budgetMinor of [-1, 1.5, 5_000_001]) {
      expect(
        managedGroupCreateSchema.safeParse({
          title: 'Team',
          occasion: 'Other',
          budgetMinor,
        }).success,
      ).toBe(false);
    }

    const baseLegacy = {
      type: 'draw' as const,
      title: 'Team',
      occasion: 'Secret Santa',
      participants: baseParticipants,
    };
    expect(groupCreateSchema.safeParse({ ...baseLegacy, budgetMinor: 5_000_000 }).success).toBe(
      true,
    );
    expect(groupCreateSchema.safeParse({ ...baseLegacy, budgetMinor: 5_000_001 }).success).toBe(
      false,
    );
    expect(groupUpdateSchema.safeParse({ budgetMinor: 5_000_000 }).success).toBe(true);
    expect(groupUpdateSchema.safeParse({ budgetMinor: 5_000_001 }).success).toBe(false);
    expect(managedGroupUpdateSchema.safeParse({ budgetMinor: 5_000_001 }).success).toBe(false);
  });

  it('accepts exactly the 11 researched occasion presets', () => {
    expect(OCCASION_PRESETS).toHaveLength(11);
    expect(WIZARD_EVENTS.map((event) => event.name)).toEqual([...OCCASION_PRESETS]);
    for (const occasion of OCCASION_PRESETS) {
      expect(occasionSchema.safeParse(occasion).success).toBe(true);
    }
    expect(occasionSchema.parse(' Secret Santa ')).toBe('Secret Santa');
    expect(occasionSchema.safeParse('Birthday').success).toBe(false);
    expect(
      managedGroupCreateSchema.safeParse({ title: 'Team', occasion: 'Birthday' }).success,
    ).toBe(false);
  });

  it('enforces real event dates and non-empty 2,048-character messages', () => {
    expect(eventDateSchema.safeParse(null).success).toBe(false);
    expect(eventDateSchema.safeParse('2026-02-30').success).toBe(false);
    expect(eventDateSchema.safeParse('25-12-2026').success).toBe(false);
    expect(eventDateSchema.safeParse('2026-12-25').success).toBe(true);

    expect(invitationMessageSchema.safeParse('   ').success).toBe(false);
    expect(invitationMessageSchema.parse('  Hello!  ')).toBe('Hello!');
    expect(invitationMessageSchema.safeParse('a'.repeat(2048)).success).toBe(true);
    expect(invitationMessageSchema.safeParse('a'.repeat(2049)).success).toBe(false);

    // Existing metadata API remains backward-compatible for omitted/null values.
    expect(managedGroupCreateSchema.safeParse({ title: 'Team', occasion: 'Other' }).success).toBe(
      true,
    );
    expect(
      managedGroupCreateSchema.safeParse({
        title: 'Team',
        occasion: 'Other',
        eventDate: null,
        description: null,
      }).success,
    ).toBe(true);
    expect(
      managedGroupCreateSchema.safeParse({
        title: 'Team',
        occasion: 'Other',
        eventDate: '2026-02-30',
      }).success,
    ).toBe(false);
    expect(
      managedGroupCreateSchema.safeParse({
        title: 'Team',
        occasion: 'Other',
        description: '   ',
      }).success,
    ).toBe(false);

    expect(groupCreateSchema.safeParse({ ...baseLegacyForTest(), message: '   ' }).success).toBe(
      false,
    );
    expect(groupUpdateSchema.safeParse({ message: '   ' }).success).toBe(false);
    expect(managedGroupUpdateSchema.safeParse({ occasion: 'Birthday' }).success).toBe(false);
    expect(managedGroupUpdateSchema.safeParse({ eventDate: '2026-02-30' }).success).toBe(false);
  });

  it('rejects duplicate participant names case-insensitively after trimming', () => {
    const duplicate = groupCreateSchema.safeParse({
      type: 'draw',
      title: 'Team',
      occasion: 'Secret Santa',
      participants: [{ name: 'Alex' }, { name: '  alex ' }, { name: 'Sam' }],
    });
    expect(duplicate.success).toBe(false);
    if (!duplicate.success) {
      expect(zodFieldErrors(duplicate.error)['participants.1.name']).toBeDefined();
    }
    expect(findDuplicateParticipantNames(['Alex', '  alex ', 'Sam'])).toEqual(['Alex']);
  });

  it('normalizes participant-name keys deterministically across locales and Unicode forms', () => {
    expect(getParticipantNameKey('  IVY  ')).toBe('ivy');
    expect(getParticipantNameKey('Jose\u0301')).toBe('josé');
    expect(getParticipantNameKey('Jose\u0301')).toBe(getParticipantNameKey(' JOSÉ '));
    expect(findDuplicateParticipantNames(['José', '  jose\u0301 '])).toEqual(['José']);

    const duplicate = participantCreateSchema.safeParse({ name: '  ivy ' });
    expect(duplicate.success).toBe(true);
    expect(findDuplicateParticipantNames(['İrem', 'i\u0307rem'])).toEqual(['İrem']);
  });

  it('rejects unsupported previous_draw and wishlist_only draw/exclusion workflows', () => {
    expect(EXCLUDE_MODES).toEqual(['none', 'manual']);
    expect(
      updateExclusionsSchema.safeParse({ excludeMode: 'previous_draw', rules: [] }).success,
    ).toBe(false);
    expect(updateExclusionsSchema.safeParse({ excludeMode: 'manual', rules: [] }).success).toBe(
      true,
    );
    expect(
      updateExclusionsSchema.safeParse({
        excludeMode: 'manual',
        rules: [
          { giverId: 'p1', excludedId: 'p2', direction: 'mutual' },
          { giverId: 'p2', excludedId: 'p1', direction: 'mutual' },
        ],
      }).success,
    ).toBe(false);
    expect(
      updateExclusionsSchema.safeParse({
        excludeMode: 'manual',
        rules: [{ giverId: 'p1', excludedId: 'p1' }],
      }).success,
    ).toBe(false);

    const legacyBase = baseLegacyForTest();
    expect(
      groupCreateSchema.safeParse({ ...legacyBase, excludeMode: 'previous_draw' }).success,
    ).toBe(false);
    expect(
      managedGroupCreateSchema.safeParse({
        title: 'Team',
        occasion: 'Other',
        excludeMode: 'previous_draw',
      }).success,
    ).toBe(false);

    const wishlistWithManual = groupCreateSchema.safeParse({
      type: 'wishlist_only',
      title: 'Wishlist',
      occasion: 'Other',
      excludeMode: 'manual',
      participants: fourParticipants,
    });
    expect(wishlistWithManual.success).toBe(false);

    const wishlistWithRules = groupCreateSchema.safeParse({
      type: 'wishlist_only',
      title: 'Wishlist',
      occasion: 'Other',
      excludeMode: 'none',
      participants: fourParticipants,
      exclusions: [{ giverId: 'A', excludedId: 'B', direction: 'mutual' }],
    });
    expect(wishlistWithRules.success).toBe(false);

    expect(
      groupCreateSchema.safeParse({
        type: 'wishlist_only',
        title: 'Wishlist',
        occasion: 'Other',
        excludeMode: 'none',
        participants: baseParticipants,
      }).success,
    ).toBe(true);

    expect(
      managedGroupCreateSchema.safeParse({
        type: 'wishlist_only',
        title: 'Wishlist',
        occasion: 'Other',
        excludeMode: 'manual',
      }).success,
    ).toBe(false);
    expect(
      managedGroupCreateSchema.safeParse({
        type: 'wishlist_only',
        title: 'Wishlist',
        occasion: 'Other',
        excludeMode: 'none',
      }).success,
    ).toBe(true);
  });

  it('enforces strict draw and redraw request bodies with explicit redraw confirmation', () => {
    expect(groupDrawSchema.safeParse({}).success).toBe(true);
    expect(groupDrawSchema.safeParse({ notifyParticipants: true }).success).toBe(false);
    expect(groupDrawSchema.safeParse({ notifyParticipants: false }).success).toBe(false);
    expect(groupDrawSchema.safeParse({ unexpected: true }).success).toBe(false);
    expect(groupDrawSchema.safeParse([]).success).toBe(false);
    expect(groupDrawSchema.safeParse(null).success).toBe(false);

    expect(groupRedrawSchema.safeParse({ confirmReset: true }).success).toBe(true);
    expect(groupRedrawSchema.safeParse({}).success).toBe(false);
    expect(groupRedrawSchema.safeParse({ confirmReset: false }).success).toBe(false);
    expect(groupRedrawSchema.safeParse({ confirmReset: 'true' }).success).toBe(false);
    expect(
      groupRedrawSchema.safeParse({ confirmReset: true, notifyParticipants: true }).success,
    ).toBe(false);
    expect(groupRedrawSchema.safeParse({ confirmReset: true, extra: true }).success).toBe(false);
    expect(groupRedrawSchema.safeParse([]).success).toBe(false);

    const missingConfirmation = groupRedrawSchema.safeParse({});
    expect(missingConfirmation.success).toBe(false);
    if (!missingConfirmation.success) {
      expect(zodFieldErrors(missingConfirmation.error).confirmReset).toBeDefined();
    }
  });
});

function baseLegacyForTest() {
  return {
    type: 'draw' as const,
    title: 'Team',
    occasion: 'Secret Santa',
    participants: baseParticipants,
  };
}
