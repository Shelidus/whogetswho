import {
  MAX_GROUP_BUDGET_MINOR,
  OCCASION_PRESETS,
  isRealCalendarDate,
} from '@/lib/validation/schemas';

/**
 * Clean-room wizard catalog derived from the verified public research
 * (`research/modelconfig_detail.json`, `research/03-domain-model-and-business-rules.md`).
 * No proprietary identifiers or assets are copied; event slugs are local.
 */
export interface WizardEventDateOption {
  /** ISO calendar date (`YYYY-MM-DD`) stored in the draft. */
  value: string;
  /** Human-readable label shown on the step. */
  label: string;
}

export interface WizardEventPreset {
  slug: string;
  name: string;
  year: number;
  dates: readonly WizardEventDateOption[];
  /** Suggested budget amounts in paise. */
  suggestedBudgetsMinor: readonly number[];
  maxBudgetMinor: number;
  /** First five events are shown before "Show more". */
  initiallyVisible: boolean;
}

/** All 19 researched INR budget tiers, stored as integer paise. */
export const GLOBAL_BUDGET_TIERS_MINOR = [
  25_000, 50_000, 75_000, 100_000, 125_000, 150_000, 175_000, 200_000, 250_000, 300_000, 375_000,
  400_000, 500_000, 750_000, 1_000_000, 1_250_000, 2_500_000, 3_750_000, 5_000_000,
] as const;

const SECRET_SANTA_NAME = OCCASION_PRESETS[0]!;
const CHRISTMAS_NAME = OCCASION_PRESETS[1]!;
const NEW_YEARS_EVE_NAME = OCCASION_PRESETS[2]!;
const DIWALI_NAME = OCCASION_PRESETS[3]!;
const WORLD_CHILDRENS_DAY_NAME = OCCASION_PRESETS[4]!;
const VALENTINES_DAY_NAME = OCCASION_PRESETS[5]!;
const RAKSHA_BANDHAN_NAME = OCCASION_PRESETS[6]!;
const EID_NAME = OCCASION_PRESETS[7]!;
const MOTHERS_DAY_NAME = OCCASION_PRESETS[8]!;
const FATHERS_DAY_NAME = OCCASION_PRESETS[9]!;
export const OTHER_EVENT_NAME = OCCASION_PRESETS[10]!;
export const INITIAL_VISIBLE_EVENT_COUNT = 5;

export const WIZARD_EVENTS: readonly WizardEventPreset[] = [
  {
    slug: 'secret-santa',
    name: SECRET_SANTA_NAME,
    year: 2026,
    dates: [
      { value: '2026-12-23', label: 'Wednesday, 23 December 2026' },
      { value: '2026-12-24', label: 'Thursday, 24 December 2026' },
      { value: '2026-12-25', label: 'Friday, 25 December 2026' },
    ],
    suggestedBudgetsMinor: [200_000, 150_000, 100_000, 50_000, 20_000],
    maxBudgetMinor: MAX_GROUP_BUDGET_MINOR,
    initiallyVisible: true,
  },
  {
    slug: 'christmas',
    name: CHRISTMAS_NAME,
    year: 2026,
    dates: [
      { value: '2026-12-23', label: 'Wednesday, 23 December 2026' },
      { value: '2026-12-24', label: 'Thursday, 24 December 2026' },
      { value: '2026-12-25', label: 'Friday, 25 December 2026' },
    ],
    suggestedBudgetsMinor: [100_000, 50_000, 30_000, 20_000, 10_000],
    maxBudgetMinor: MAX_GROUP_BUDGET_MINOR,
    initiallyVisible: true,
  },
  {
    slug: 'new-years-eve',
    name: NEW_YEARS_EVE_NAME,
    year: 2026,
    dates: [
      { value: '2026-12-31', label: 'Thursday, 31 December 2026' },
      { value: '2027-01-01', label: 'Friday, 01 January 2027' },
      { value: '2027-01-04', label: 'Monday, 04 January 2027' },
    ],
    suggestedBudgetsMinor: [200_000, 100_000, 50_000, 20_000, 10_000],
    maxBudgetMinor: MAX_GROUP_BUDGET_MINOR,
    initiallyVisible: true,
  },
  {
    slug: 'diwali',
    name: DIWALI_NAME,
    year: 2026,
    dates: [
      { value: '2026-12-24', label: 'Thursday, 24 December 2026' },
      { value: '2026-12-25', label: 'Friday, 25 December 2026' },
      { value: '2026-12-30', label: 'Wednesday, 30 December 2026' },
    ],
    suggestedBudgetsMinor: [200_000, 150_000, 100_000, 50_000, 20_000],
    maxBudgetMinor: MAX_GROUP_BUDGET_MINOR,
    initiallyVisible: true,
  },
  {
    slug: 'world-childrens-day',
    name: WORLD_CHILDRENS_DAY_NAME,
    year: 2026,
    dates: [
      { value: '2026-12-25', label: 'Friday, 25 December 2026' },
      { value: '2027-01-07', label: 'Thursday, 07 January 2027' },
    ],
    suggestedBudgetsMinor: [5_000_000, 150_000, 100_000, 50_000, 20_000],
    maxBudgetMinor: MAX_GROUP_BUDGET_MINOR,
    initiallyVisible: true,
  },
  {
    slug: 'valentines-day',
    name: VALENTINES_DAY_NAME,
    year: 2027,
    dates: [
      { value: '2026-12-20', label: 'Sunday, 20 December 2026' },
      { value: '2027-02-14', label: 'Sunday, 14 February 2027' },
    ],
    suggestedBudgetsMinor: [50_000, 20_000],
    maxBudgetMinor: MAX_GROUP_BUDGET_MINOR,
    initiallyVisible: false,
  },
  {
    slug: 'raksha-bandhan',
    name: RAKSHA_BANDHAN_NAME,
    year: 2026,
    dates: [{ value: '2026-12-25', label: 'Friday, 25 December 2026' }],
    suggestedBudgetsMinor: [200_000, 50_000],
    maxBudgetMinor: MAX_GROUP_BUDGET_MINOR,
    initiallyVisible: false,
  },
  {
    slug: 'eid',
    name: EID_NAME,
    year: 2027,
    dates: [{ value: '2027-03-09', label: 'Tuesday, 09 March 2027' }],
    suggestedBudgetsMinor: [200_000],
    maxBudgetMinor: MAX_GROUP_BUDGET_MINOR,
    initiallyVisible: false,
  },
  {
    slug: 'mothers-day',
    name: MOTHERS_DAY_NAME,
    year: 2027,
    dates: [],
    suggestedBudgetsMinor: [200_000, 150_000, 100_000, 50_000, 20_000],
    maxBudgetMinor: MAX_GROUP_BUDGET_MINOR,
    initiallyVisible: false,
  },
  {
    slug: 'fathers-day',
    name: FATHERS_DAY_NAME,
    year: 2027,
    dates: [],
    suggestedBudgetsMinor: [200_000, 150_000, 100_000, 50_000, 20_000],
    maxBudgetMinor: MAX_GROUP_BUDGET_MINOR,
    initiallyVisible: false,
  },
  {
    slug: 'other',
    name: OTHER_EVENT_NAME,
    year: 2026,
    dates: [],
    suggestedBudgetsMinor: [200_000, 150_000, 100_000, 50_000, 20_000],
    maxBudgetMinor: MAX_GROUP_BUDGET_MINOR,
    initiallyVisible: false,
  },
];

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export function findEventPreset(name: string | null | undefined): WizardEventPreset | null {
  if (typeof name !== 'string') return null;
  const normalized = name.trim();
  if (!normalized) return null;
  return WIZARD_EVENTS.find((event) => event.name === normalized) ?? null;
}

export function getEventDates(
  occasion: string | null | undefined,
): readonly WizardEventDateOption[] {
  return findEventPreset(occasion)?.dates ?? [];
}

export function getSuggestedBudgets(occasion: string | null | undefined): readonly number[] {
  const event = findEventPreset(occasion);
  return event && event.suggestedBudgetsMinor.length > 0
    ? event.suggestedBudgetsMinor
    : GLOBAL_BUDGET_TIERS_MINOR;
}

export function getMaxBudgetForOccasion(occasion: string | null | undefined): number {
  return findEventPreset(occasion)?.maxBudgetMinor ?? MAX_GROUP_BUDGET_MINOR;
}

export function getDefaultGroupName(event: WizardEventPreset): string {
  return event.name === OTHER_EVENT_NAME ? '' : `${event.name} ${event.year}`;
}

export function getMessageSubject(occasion: string, groupName: string): string {
  const namedGroup = groupName.trim();
  if (namedGroup) return namedGroup;
  const selected = occasion.trim();
  if (!selected || selected === OTHER_EVENT_NAME) return 'your celebration';
  return selected;
}

export function getDefaultInvitationMessage(subject: string): string {
  const normalized = subject.trim() || 'your celebration';
  return `✨ You've been invited to make a wish list and draw a name for ${normalized}!`;
}

/** Formats integer paise using deterministic Indian digit grouping. */
export function formatInrMinor(minor: number): string {
  const safe = Number.isFinite(minor) ? Math.trunc(minor) : 0;
  const sign = safe < 0 ? '-' : '';
  const absolute = Math.abs(safe);
  const rupees = Math.floor(absolute / 100);
  const paise = absolute % 100;
  let digits = String(rupees);
  if (digits.length > 3) {
    const lastThree = digits.slice(-3);
    const rest = digits.slice(0, -3);
    digits = `${rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${lastThree}`;
  }
  return `${sign}₹${digits}${paise > 0 ? `.${String(paise).padStart(2, '0')}` : ''}`;
}

export function isRealIsoDate(value: string): boolean {
  return isRealCalendarDate(value);
}

export function formatIsoDateLong(value: string): string {
  if (!isRealIsoDate(value)) return value;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  const day = DAY_NAMES[parsed.getUTCDay()] ?? '';
  const month = MONTH_NAMES[parsed.getUTCMonth()] ?? '';
  const date = String(parsed.getUTCDate()).padStart(2, '0');
  return `${day}, ${date} ${month} ${parsed.getUTCFullYear()}`;
}

/**
 * Parses a custom rupee amount (up to two decimal places) into integer paise.
 * Returns null for blank or malformed input so callers can block progression.
 */
export function parseRupeesToMinor(input: string): number | null {
  const trimmed = input.trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(trimmed)) return null;
  const [rupeePart = '0', paisePart = ''] = trimmed.split('.');
  const rupees = Number(rupeePart);
  const paise = Number(paisePart.padEnd(2, '0') || '0');
  if (!Number.isSafeInteger(rupees) || !Number.isSafeInteger(paise)) return null;
  const minor = rupees * 100 + paise;
  return Number.isSafeInteger(minor) ? minor : null;
}

/** Converts stored paise to a plain editable rupee string (no symbol/grouping). */
export function minorToRupeesInput(minor: number): string {
  const absolute = Math.abs(Math.trunc(minor));
  const rupees = Math.floor(absolute / 100);
  const paise = absolute % 100;
  return paise > 0 ? `${rupees}.${String(paise).padStart(2, '0')}` : String(rupees);
}
