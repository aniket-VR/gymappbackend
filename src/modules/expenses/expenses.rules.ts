import { addDays, type CalendarDate } from '../../utils/dates.js';

// Pure rules for pay periods and payouts. No database access, so they are unit-tested directly.

/** A pay month, "YYYY-MM". */
export type PayMonth = string;

export const monthOf = (date: CalendarDate): PayMonth => date.slice(0, 7);
export const monthStart = (month: PayMonth): CalendarDate => `${month}-01`;

/** Last day of the month. */
export function monthEnd(month: PayMonth): CalendarDate {
  const [year, mon] = month.split('-').map(Number) as [number, number];
  const next = mon === 12 ? `${year + 1}-01-01` : `${year}-${String(mon + 1).padStart(2, '0')}-01`;
  return addDays(next, -1);
}

export const PAYOUT_STATUSES = ['NOT_DUE', 'UNPAID', 'PARTIALLY_PAID', 'PAID', 'OVERPAID'] as const;
export type PayoutStatus = (typeof PAYOUT_STATUSES)[number];

/** Payouts for a month compared with what was earned (salary, or commission). */
export function payoutStatus(earnedPaise: number, paidPaise: number): PayoutStatus {
  if (paidPaise > earnedPaise) return 'OVERPAID';
  if (earnedPaise === 0) return 'NOT_DUE';
  if (paidPaise === earnedPaise) return 'PAID';
  return paidPaise === 0 ? 'UNPAID' : 'PARTIALLY_PAID';
}

/** Whether a staff member was employed during any part of the month. */
export function employedDuring(
  month: PayMonth,
  joinedOn: CalendarDate | null,
  leftOn: CalendarDate | null,
): boolean {
  return (!joinedOn || joinedOn <= monthEnd(month)) && (!leftOn || leftOn >= monthStart(month));
}

/** How far back an expense's paidAt may go (same window as member payments). */
export const EXPENSE_BACKDATE_DAYS = 30;
