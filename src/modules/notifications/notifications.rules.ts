import type {
  NotificationChannel,
  NotificationType,
  StaffDigestFrequency,
} from '../../generated/prisma/client.js';
import { addDays, type CalendarDate, daysBetween } from '../../utils/dates.js';

// Pure rules for who gets what, on which channel, and when. No database access: unit-tested.

/**
 * Transactional: they ignore the recipient's opt-outs. Receipts, and the platform's billing
 * notices to gym owners (invoices, payments, access ending, read-only).
 */
export const ESSENTIAL_TYPES: readonly NotificationType[] = [
  'PAYMENT_RECEIPT',
  'REFUND_RECEIPT',
  'PLATFORM_INVOICE',
  'PLATFORM_PAYMENT',
  'PLATFORM_BILLING_ALERT',
];

/** Channels besides the in-app inbox (which every notification is). */
export const TYPE_CHANNELS: Record<NotificationType, readonly NotificationChannel[]> = {
  PAYMENT_RECEIPT: ['EMAIL', 'PUSH'],
  REFUND_RECEIPT: ['EMAIL', 'PUSH'],
  PT_SESSION_LOGGED: ['PUSH'],
  PT_SESSION_VOIDED: ['PUSH'],
  CHECK_IN: ['PUSH'],
  MEMBERSHIP_EXPIRING: ['EMAIL', 'PUSH'],
  MEMBERSHIP_EXPIRED: ['EMAIL', 'PUSH'],
  PAYMENT_DUE: ['EMAIL', 'PUSH'],
  STAFF_DIGEST: ['EMAIL'],
  PLATFORM_INVOICE: ['EMAIL'],
  PLATFORM_PAYMENT: ['EMAIL'],
  PLATFORM_BILLING_ALERT: ['EMAIL'],
  LEAD_RECEIVED: ['EMAIL', 'PUSH'],
};

/** Notifications from GymConnect itself to a gym's owners (about the gym's subscription). */
export const PLATFORM_TYPES: readonly NotificationType[] = [
  'PLATFORM_INVOICE',
  'PLATFORM_PAYMENT',
  'PLATFORM_BILLING_ALERT',
];

export interface UserPreferences {
  notifyEmail: boolean;
  notifyPush: boolean;
}

/** The channels to deliver a notification on, after the recipient's opt-outs. */
export function deliveryChannels(
  type: NotificationType,
  prefs: UserPreferences,
): NotificationChannel[] {
  const essential = ESSENTIAL_TYPES.includes(type);
  return TYPE_CHANNELS[type].filter(
    (channel) => essential || (channel === 'EMAIL' ? prefs.notifyEmail : prefs.notifyPush),
  );
}

/** Attempts per delivery before it is marked FAILED. */
export const MAX_DELIVERY_ATTEMPTS = 5;

/** Wait before the next attempt: 1, 4, 16, 64 minutes (capped at 2 hours). */
export function retryDelayMs(attempts: number): number {
  return Math.min(60_000 * 4 ** Math.max(0, attempts - 1), 2 * 60 * 60 * 1000);
}

/** Hour of the day (0-23) at `now` in a time zone. */
export function localHourIn(timeZone: string, now: Date): number {
  const hour = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', hourCycle: 'h23' })
    .formatToParts(now)
    .find((p) => p.type === 'hour')?.value;
  return Number(hour ?? 0);
}

/** Reminders go out from the gym's reminder hour on (later runs that day catch up, deduplicated). */
export const reminderWindowOpen = (localHour: number, reminderHour: number): boolean =>
  localHour >= reminderHour;

/** End dates to remind about today: today + each configured number of days. */
export function expiringEndDates(today: CalendarDate, days: readonly number[]): CalendarDate[] {
  return [...new Set(days)].map((d) => addDays(today, d));
}

/**
 * Which reminder period a sale with money due is in: 1 from `interval` days after the sale, 2
 * from twice that... null before the first. One reminder per period (the dedupe key).
 */
export function duesPeriod(
  soldOn: CalendarDate,
  today: CalendarDate,
  interval: number,
): number | null {
  const days = daysBetween(soldOn, today);
  return days < interval ? null : Math.floor(days / interval);
}

/** Day of the week (0 Sunday ... 6 Saturday) of a calendar date. */
export const dayOfWeek = (date: CalendarDate): number => new Date(`${date}T00:00:00Z`).getUTCDay();

/** Whether a staff digest goes out on this local date: daily, or Mondays. */
export function digestDue(frequency: StaffDigestFrequency, today: CalendarDate): boolean {
  if (frequency === 'DAILY') return true;
  return frequency === 'WEEKLY' && dayOfWeek(today) === 1;
}

/** Rs amounts as people in India write them: ₹1,50,000.00 */
export function formatRupees(paise: number): string {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(paise / 100);
}

/** 6 Dec 2026 */
export function formatDate(date: CalendarDate): string {
  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${date}T00:00:00Z`));
}
