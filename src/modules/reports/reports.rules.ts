import { addDays, type CalendarDate, daysBetween, fromCalendarDate } from '../../utils/dates.js';
import { monthEnd, monthOf, monthStart } from '../expenses/expenses.rules.js';

// Pure report rules: date ranges and period buckets. No database access, so they are unit-tested
// directly. The SQL in reports.repository.ts buckets dates the same way (see bucketSql).

/** Longest date range one report may cover. */
export const MAX_REPORT_RANGE_DAYS = 366;

export const REPORT_GROUPS = ['day', 'week', 'month'] as const;
export type ReportGroup = (typeof REPORT_GROUPS)[number];

/** Days of gap after a subscription ends within which a new one still counts as a renewal. */
export const DEFAULT_RENEWAL_GRACE_DAYS = 30;
export const MAX_RENEWAL_GRACE_DAYS = 90;

/** Default "has not come in for" threshold of the inactive-members report. */
export const DEFAULT_INACTIVE_DAYS = 14;
export const MAX_INACTIVE_DAYS = 365;

/** Members expiring within this many days (today included) count as "expiring soon". */
export const EXPIRING_SOON_DAYS = 7;

/** Most rows one CSV download of a paginated report may hold. */
export const MAX_CSV_ROWS = 10_000;

export interface DateRange {
  from: CalendarDate;
  to: CalendarDate;
}

/** ISO weekday: Monday 1 ... Sunday 7. */
export function isoWeekday(date: CalendarDate): number {
  const day = fromCalendarDate(date).getUTCDay();
  return day === 0 ? 7 : day;
}

/**
 * The bucket a date falls in: the date itself (day), the Monday of its ISO week (week), or
 * "YYYY-MM" (month).
 */
export function periodKey(date: CalendarDate, group: ReportGroup): string {
  if (group === 'day') return date;
  if (group === 'week') return addDays(date, 1 - isoWeekday(date));
  return monthOf(date);
}

/** First and last day of a bucket. */
export function periodBounds(key: string, group: ReportGroup): DateRange {
  if (group === 'day') return { from: key, to: key };
  if (group === 'week') return { from: key, to: addDays(key, 6) };
  return { from: monthStart(key), to: monthEnd(key) };
}

/** Every bucket touching the range, in order (so empty periods still appear, as zeros). */
export function periodsBetween(range: DateRange, group: ReportGroup): string[] {
  const keys: string[] = [];
  let key = periodKey(range.from, group);
  while (periodBounds(key, group).from <= range.to) {
    keys.push(key);
    key = periodKey(addDays(periodBounds(key, group).to, 1), group);
  }
  return keys;
}

/**
 * The range a report covers: the given dates, else the month so far. `to` defaults to today
 * (and `from` to the first of `to`'s month). Validation has already capped the length.
 */
export function resolveRange(
  query: { from?: CalendarDate | undefined; to?: CalendarDate | undefined },
  today: CalendarDate,
): DateRange {
  const to = query.to ?? (query.from && query.from > today ? query.from : today);
  const from = query.from ?? monthStart(monthOf(to));
  return { from, to };
}

/** The period size when none is asked for: day up to 31 days, week up to 92, else month. */
export function defaultGroup(range: DateRange): ReportGroup {
  const days = daysBetween(range.from, range.to) + 1;
  if (days <= 31) return 'day';
  return days <= 92 ? 'week' : 'month';
}

/** Validation helper: the problem with a from/to pair, or null. */
export function rangeProblem(from: CalendarDate | undefined, to: CalendarDate | undefined) {
  if (!from || !to) return null;
  if (from > to) return 'must not be before from';
  if (daysBetween(from, to) >= MAX_REPORT_RANGE_DAYS) {
    return `range must be at most ${MAX_REPORT_RANGE_DAYS} days`;
  }
  return null;
}

/**
 * The day whose membership count stands for a bucket: its last day, or today while the bucket
 * is still running. Null for buckets entirely in the future.
 */
export function snapshotDay(key: string, group: ReportGroup, today: CalendarDate) {
  const { from, to } = periodBounds(key, group);
  if (from > today) return null;
  return to < today ? to : today;
}

/** part / whole as a fraction rounded to 4 decimals; null when there is nothing to divide by. */
export function ratio(part: number, whole: number): number | null {
  if (whole <= 0) return null;
  return Math.round((part / whole) * 10_000) / 10_000;
}

/**
 * Whether a subscription sale is the member's first, a renewal, or a return after a lapse:
 * compared with the latest end date of the member's earlier (non-cancelled) subscriptions. A
 * renewal leaves a gap of at most `graceDays` days (0 = starts the day after, or earlier).
 */
export type SaleType = 'NEW' | 'RENEWAL' | 'RETURNING';
export function saleType(
  startDate: CalendarDate,
  previousEnd: CalendarDate | null,
  graceDays: number,
): SaleType {
  if (previousEnd === null) return 'NEW';
  return startDate <= addDays(previousEnd, graceDays + 1) ? 'RENEWAL' : 'RETURNING';
}
