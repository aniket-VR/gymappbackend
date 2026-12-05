import { type CalendarDate, daysBetween } from '../../utils/dates.js';

// Pure rules about subscription dates. No database access, so they are unit-tested directly.

export const SUBSCRIPTION_STATUSES = [
  'UPCOMING',
  'ACTIVE',
  'FROZEN',
  'EXPIRED',
  'CANCELLED',
] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

/** A member's overall state, from their subscriptions. */
export const MEMBERSHIP_STATUSES = ['ACTIVE', 'FROZEN', 'UPCOMING', 'EXPIRED', 'NONE'] as const;
export type MembershipStatus = (typeof MEMBERSHIP_STATUSES)[number];

export interface DateRange {
  startDate: CalendarDate;
  endDate: CalendarDate;
}

export interface SubscriptionDates extends DateRange {
  cancelled: boolean;
  freezes: DateRange[];
}

/** Inclusive ranges overlap when each starts on or before the other ends. */
export const rangesOverlap = (a: DateRange, b: DateRange): boolean =>
  a.startDate <= b.endDate && b.startDate <= a.endDate;

export const rangeDays = (range: DateRange): number =>
  daysBetween(range.startDate, range.endDate) + 1;

export function subscriptionStatus(
  sub: SubscriptionDates,
  today: CalendarDate,
): SubscriptionStatus {
  if (sub.cancelled) return 'CANCELLED';
  if (today < sub.startDate) return 'UPCOMING';
  if (today > sub.endDate) return 'EXPIRED';
  const frozen = sub.freezes.some((f) => f.startDate <= today && today <= f.endDate);
  return frozen ? 'FROZEN' : 'ACTIVE';
}

/** Days and number of freezes used so far (scheduled freezes included). */
export function freezeUsage(freezes: DateRange[]): { daysUsed: number; countUsed: number } {
  return {
    daysUsed: freezes.reduce((sum, f) => sum + rangeDays(f), 0),
    countUsed: freezes.length,
  };
}

/**
 * The subscription that best describes a member today: the running one (active or frozen), else
 * the next upcoming one. `hasAnyPast` distinguishes EXPIRED from NONE when nothing is current.
 */
export function pickCurrent<T>(
  subs: { sub: T; status: SubscriptionStatus; startDate: CalendarDate }[],
  hasAnyPast: boolean,
): { status: MembershipStatus; sub: T | null } {
  const running = subs.find((s) => s.status === 'ACTIVE' || s.status === 'FROZEN');
  if (running) return { status: running.status as 'ACTIVE' | 'FROZEN', sub: running.sub };
  const upcoming = subs
    .filter((s) => s.status === 'UPCOMING')
    .sort((a, b) => (a.startDate < b.startDate ? -1 : 1))[0];
  if (upcoming) return { status: 'UPCOMING', sub: upcoming.sub };
  return { status: hasAnyPast ? 'EXPIRED' : 'NONE', sub: null };
}
