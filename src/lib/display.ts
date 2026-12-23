import {
  formatInrMinor,
  formatIsoDateLong,
  minorToRupeesInput,
  parseRupeesToMinor,
} from '@/lib/wizard/catalog';

export function formatEventDateLabel(value: string | null | undefined): string | null {
  if (!value) return null;
  return formatIsoDateLong(value);
}

export function formatBudgetLabel(
  budgetMinor: number | null | undefined,
  currency: string,
): string | null {
  if (budgetMinor === null || budgetMinor === undefined) return null;
  const code = currency.trim().toUpperCase() || 'INR';
  if (code === 'INR') return formatInrMinor(budgetMinor);
  try {
    return new Intl.NumberFormat('en', {
      style: 'currency',
      currency: code,
    }).format(budgetMinor / 100);
  } catch {
    return `${code} ${(budgetMinor / 100).toFixed(2)}`;
  }
}

export function formatDateTimeLabel(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

export function formatGroupStatusLabel(status: string): string {
  switch (status) {
    case 'draft':
      return 'Draft';
    case 'open':
      return 'Open';
    case 'drawn':
      return 'Drawn';
    case 'archived':
      return 'Archived';
    default:
      return status;
  }
}

export function formatGroupTypeLabel(type: string): string {
  switch (type) {
    case 'draw':
      return 'Secret Santa draw';
    case 'wishlist_only':
      return 'Wish list only';
    default:
      return type;
  }
}

export function formatInviteStatusLabel(status: string): string {
  switch (status) {
    case 'pending':
      return 'Pending';
    case 'joined':
      return 'Joined';
    case 'opened_reveal':
      return 'Opened reveal';
    default:
      return status;
  }
}

export function formatExcludeModeLabel(mode: string): string {
  switch (mode) {
    case 'none':
      return 'No exclusions';
    case 'manual':
      return 'Manual exclusions';
    case 'previous_draw':
      return 'Previous draw exclusions';
    default:
      return mode;
  }
}

export function formatBudgetInputValue(budgetMinor: number | null | undefined): string {
  if (budgetMinor === null || budgetMinor === undefined) return '';
  return minorToRupeesInput(budgetMinor);
}

export function parseBudgetInput(
  raw: string,
): { ok: true; value: number | null } | { ok: false } {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return { ok: true, value: null };
  const parsed = parseRupeesToMinor(trimmed);
  if (parsed === null) return { ok: false };
  return { ok: true, value: parsed };
}
