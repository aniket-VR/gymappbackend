import type { CalendarDate } from '../../utils/dates.js';
import type { DateRange } from '../subscriptions/subscriptions.rules.js';

// Pure rules about PT credits. No database access, so they are unit-tested directly.

export const PT_CREDIT_STATUSES = [
  'UPCOMING',
  'ACTIVE',
  'USED_UP',
  'EXPIRED',
  'CANCELLED',
] as const;
export type PtCreditStatus = (typeof PT_CREDIT_STATUSES)[number];

/** How far back a session may be logged (a trainer catching up after a busy week). */
export const SESSION_BACKDATE_DAYS = 7;

export interface CreditState extends DateRange {
  /** The credit, or for PLAN credits the subscription, was cancelled. */
  cancelled: boolean;
  sessionsTotal: number;
  sessionsUsed: number;
}

export function creditStatus(credit: CreditState, today: CalendarDate): PtCreditStatus {
  if (credit.cancelled) return 'CANCELLED';
  if (credit.sessionsUsed >= credit.sessionsTotal) return 'USED_UP';
  if (today < credit.startDate) return 'UPCOMING';
  if (today > credit.endDate) return 'EXPIRED';
  return 'ACTIVE';
}

/** Why a session cannot be logged on `date`, or null when it can. */
export function sessionDateProblem(
  credit: DateRange,
  date: CalendarDate,
  today: CalendarDate,
  backdateLimit: CalendarDate,
  frozen: DateRange[],
): string | null {
  if (date > today) return 'a session cannot be logged in advance';
  if (date < backdateLimit) {
    return `sessions can be logged up to ${SESSION_BACKDATE_DAYS} days after they happen`;
  }
  if (date < credit.startDate || date > credit.endDate) {
    return `must be within the credit's validity (${credit.startDate} to ${credit.endDate})`;
  }
  if (frozen.some((f) => f.startDate <= date && date <= f.endDate)) {
    return 'the membership is frozen on that day';
  }
  return null;
}

/** Whole years between a date of birth and today. */
export function ageOn(dateOfBirth: CalendarDate, today: CalendarDate): number {
  const years = Number(today.slice(0, 4)) - Number(dateOfBirth.slice(0, 4));
  return today.slice(5) < dateOfBirth.slice(5) ? years - 1 : years;
}
