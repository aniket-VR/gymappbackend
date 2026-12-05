// Calendar dates (no time of day) are exchanged as "YYYY-MM-DD" strings and stored in DATE
// columns, which Prisma maps to Date objects at UTC midnight. Strings in this format compare
// correctly with < and >, so they are used directly for date logic.

export type CalendarDate = string;

const DAY_MS = 86_400_000;

/** Date (UTC midnight, as Prisma returns DATE columns) -> "YYYY-MM-DD". */
export const dateString = (date: Date): CalendarDate => date.toISOString().slice(0, 10);

export const toCalendarDate = (date: Date | null): CalendarDate | null =>
  date ? dateString(date) : null;

/** "YYYY-MM-DD" -> Date at UTC midnight, for writing DATE columns. */
export const fromCalendarDate = (value: CalendarDate): Date => new Date(`${value}T00:00:00.000Z`);

export function addDays(date: CalendarDate, days: number): CalendarDate {
  return dateString(new Date(fromCalendarDate(date).getTime() + days * DAY_MS));
}

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: CalendarDate, to: CalendarDate): number {
  return Math.round((fromCalendarDate(to).getTime() - fromCalendarDate(from).getTime()) / DAY_MS);
}

/** Today's date in an IANA time zone, e.g. todayIn('Asia/Kolkata'). */
export function todayIn(timeZone: string, now: Date = new Date()): CalendarDate {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

const daysInMonth = (year: number, monthIndex: number) =>
  new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();

/**
 * Last day (inclusive) of a plan that starts on `start`.
 *   DAY:   start + n - 1               (a 1-day pass ends the day it starts)
 *   MONTH: the day before the same day-of-month n months later (15 Jan + 1 -> 14 Feb). When that
 *          day does not exist, the plan ends on the last day of that month (31 Jan + 1 -> 28/29
 *          Feb; 31 Mar + 1 -> 30 Apr), so members never lose days to short months.
 */
export function planEndDate(
  start: CalendarDate,
  value: number,
  unit: 'DAY' | 'MONTH',
): CalendarDate {
  if (unit === 'DAY') return addDays(start, value - 1);
  const [year, month, day] = start.split('-').map(Number) as [number, number, number];
  const targetIndex = month - 1 + value;
  const targetYear = year + Math.floor(targetIndex / 12);
  const targetMonth = targetIndex % 12;
  const lastDay = daysInMonth(targetYear, targetMonth);
  if (day > lastDay) return dateString(new Date(Date.UTC(targetYear, targetMonth, lastDay)));
  return addDays(dateString(new Date(Date.UTC(targetYear, targetMonth, day))), -1);
}
