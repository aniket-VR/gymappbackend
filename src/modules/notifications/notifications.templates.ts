import type { NotificationType } from '../../generated/prisma/client.js';
import { type CalendarDate } from '../../utils/dates.js';
import { formatDate, formatRupees } from './notifications.rules.js';

// What each notification says. Pure functions: rendered once, when the notification is created.

export interface NotificationContent {
  type: NotificationType;
  title: string;
  body: string;
  /** Ids the apps use to open the right screen. Strings only (push data payloads). */
  data: Record<string, string>;
}

const METHOD_LABEL: Record<string, string> = {
  CASH: 'cash',
  UPI: 'UPI',
  CARD: 'card',
  BANK_TRANSFER: 'bank transfer',
  CHEQUE: 'cheque',
  OTHER: 'other',
};

const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

export function receipt(input: {
  gymId: string;
  gymName: string;
  kind: 'PAYMENT' | 'REFUND';
  paymentId: string;
  receiptNo: string;
  amountPaise: number;
  method: string;
  saleName: string;
  amountDuePaise: number;
}): NotificationContent {
  const amount = formatRupees(input.amountPaise);
  const method = METHOD_LABEL[input.method] ?? input.method;
  const refund = input.kind === 'REFUND';
  const due =
    !refund && input.amountDuePaise > 0 ? ` Still due: ${formatRupees(input.amountDuePaise)}.` : '';
  return {
    type: refund ? 'REFUND_RECEIPT' : 'PAYMENT_RECEIPT',
    title: clip(
      refund ? `Refund from ${input.gymName}` : `Payment received by ${input.gymName}`,
      150,
    ),
    body: refund
      ? `${amount} was refunded to you by ${method} for ${input.saleName}. Voucher ${input.receiptNo}.`
      : `${amount} received by ${method} for ${input.saleName}. Receipt ${input.receiptNo}.${due}`,
    data: { gymId: input.gymId, paymentId: input.paymentId },
  };
}

export function ptSession(input: {
  gymId: string;
  gymName: string;
  creditId: string;
  trainerName: string;
  sessionDate: CalendarDate;
  sessionsLeft: number;
  voided: boolean;
}): NotificationContent {
  const left = `${input.sessionsLeft} session${input.sessionsLeft === 1 ? '' : 's'} left`;
  return {
    type: input.voided ? 'PT_SESSION_VOIDED' : 'PT_SESSION_LOGGED',
    title: clip(
      input.voided
        ? `PT session removed at ${input.gymName}`
        : `PT session with ${input.trainerName}`,
      150,
    ),
    body: input.voided
      ? `Your PT session of ${formatDate(input.sessionDate)} was removed and given back. ${left}.`
      : `Session on ${formatDate(input.sessionDate)} recorded at ${input.gymName}. ${left}.`,
    data: { gymId: input.gymId, ptCreditId: input.creditId },
  };
}

export function checkIn(input: {
  gymId: string;
  gymName: string;
  branchName: string;
  checkInId: string;
  time: string;
}): NotificationContent {
  return {
    type: 'CHECK_IN',
    title: clip(`Checked in at ${input.gymName}`, 150),
    body: `You were checked in at ${input.branchName} at ${input.time}. Not you? Tell the front desk.`,
    data: { gymId: input.gymId, checkInId: input.checkInId },
  };
}

export function membershipExpiring(input: {
  gymId: string;
  gymName: string;
  subscriptionId: string;
  planName: string;
  endDate: CalendarDate;
  daysLeft: number;
}): NotificationContent {
  const when = input.daysLeft === 1 ? 'tomorrow' : `in ${input.daysLeft} days`;
  return {
    type: 'MEMBERSHIP_EXPIRING',
    title: clip(`Your ${input.gymName} membership ends ${when}`, 150),
    body: `${input.planName} ends on ${formatDate(input.endDate)}. Renew at the front desk to keep training without a break.`,
    data: { gymId: input.gymId, subscriptionId: input.subscriptionId },
  };
}

export function membershipExpired(input: {
  gymId: string;
  gymName: string;
  subscriptionId: string;
  planName: string;
  endDate: CalendarDate;
}): NotificationContent {
  return {
    type: 'MEMBERSHIP_EXPIRED',
    title: clip(`Your ${input.gymName} membership has ended`, 150),
    body: `${input.planName} ended on ${formatDate(input.endDate)}. We would love to see you back: renew at the front desk.`,
    data: { gymId: input.gymId, subscriptionId: input.subscriptionId },
  };
}

export function paymentDue(input: {
  gymId: string;
  gymName: string;
  saleType: 'SUBSCRIPTION' | 'PT_CREDIT';
  saleId: string;
  saleName: string;
  amountDuePaise: number;
}): NotificationContent {
  return {
    type: 'PAYMENT_DUE',
    title: clip(`Payment due at ${input.gymName}`, 150),
    body: `${formatRupees(input.amountDuePaise)} is still due for ${input.saleName}. Please pay at the front desk.`,
    data: {
      gymId: input.gymId,
      [input.saleType === 'SUBSCRIPTION' ? 'subscriptionId' : 'ptCreditId']: input.saleId,
    },
  };
}

export interface DigestFigures {
  expiringCount: number;
  dueCount: number;
  duePaise: number;
  /** Null when the recipient does not handle payroll. */
  unpaidSalaries: { month: string; count: number; duePaise: number } | null;
}

export function staffDigest(input: {
  gymId: string;
  gymName: string;
  date: CalendarDate;
  figures: DigestFigures;
}): NotificationContent {
  const f = input.figures;
  const lines = [
    `Memberships ending in the next 7 days: ${f.expiringCount}`,
    `Sales with money due: ${f.dueCount} (${formatRupees(f.duePaise)})`,
  ];
  if (f.unpaidSalaries) {
    lines.push(
      `Unpaid salaries for ${f.unpaidSalaries.month}: ${f.unpaidSalaries.count} (${formatRupees(f.unpaidSalaries.duePaise)})`,
    );
  }
  return {
    type: 'STAFF_DIGEST',
    title: clip(`${input.gymName}: summary for ${formatDate(input.date)}`, 150),
    body: lines.join('\n'),
    data: { gymId: input.gymId },
  };
}

/** The email for a notification: the same words, plus how to stop optional ones. */
export function emailText(
  content: { type: NotificationType; body: string },
  essential: boolean,
): string {
  const footer = essential
    ? 'You receive this because you are a member. Open the GymConnect app for details.'
    : 'You can turn these emails off in the GymConnect app: Settings > Notifications.';
  return `${content.body}\n\n--\n${footer}`;
}
