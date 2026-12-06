import type { NotificationType } from '../../generated/prisma/client.js';
import { type CalendarDate } from '../../utils/dates.js';
import { formatDate, formatRupees, PLATFORM_TYPES } from './notifications.rules.js';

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

/**
 * To the branch's owners and managers: someone found the branch through discovery. Only what
 * the person typed in the form; the staff member opens the lead for their contact details.
 */
export function leadReceived(input: {
  gymId: string;
  branchName: string;
  leadId: string;
  kind: 'ENQUIRY' | 'TRIAL_VISIT';
  fullName: string;
  preferredDate: CalendarDate | null;
}): NotificationContent {
  const what =
    input.kind === 'TRIAL_VISIT' && input.preferredDate
      ? `a free trial visit on ${formatDate(input.preferredDate)}`
      : 'information';
  return {
    type: 'LEAD_RECEIVED',
    title: clip(`New enquiry for ${input.branchName}`, 150),
    body: `${clip(input.fullName, 100)} asked for ${what} at ${input.branchName}. Open Leads to reply.`,
    data: { gymId: input.gymId, leadId: input.leadId },
  };
}

/** The email for a notification: the same words, plus how to stop optional ones. */
export function emailText(
  content: { type: NotificationType; body: string },
  essential: boolean,
): string {
  const footer = PLATFORM_TYPES.includes(content.type)
    ? "You receive this because you own this gym on GymConnect. See the gym's Billing page."
    : essential
      ? 'You receive this because you are a member. Open the GymConnect app for details.'
      : 'You can turn these emails off in the GymConnect app: Settings > Notifications.';
  return `${content.body}\n\n--\n${footer}`;
}

// ----- Platform billing (Phase 12): from GymConnect to a gym's owners -------------------------

export function platformInvoice(input: {
  gymId: string;
  gymName: string;
  invoiceId: string;
  invoiceNo: string;
  planName: string;
  periodStart: CalendarDate;
  periodEnd: CalendarDate;
  totalPaise: number;
  dueOn: CalendarDate;
}): NotificationContent {
  return {
    type: 'PLATFORM_INVOICE',
    title: clip(`GymConnect invoice ${input.invoiceNo} for ${input.gymName}`, 150),
    body:
      `Invoice ${input.invoiceNo}: ${input.planName} plan from ${formatDate(input.periodStart)} ` +
      `to ${formatDate(input.periodEnd)}, ${formatRupees(input.totalPaise)} (GST included), ` +
      `due by ${formatDate(input.dueOn)}.`,
    data: { gymId: input.gymId, platformInvoiceId: input.invoiceId },
  };
}

export function platformPayment(input: {
  gymId: string;
  gymName: string;
  invoiceId: string;
  invoiceNo: string;
  planName: string;
  totalPaise: number;
  periodEnd: CalendarDate;
}): NotificationContent {
  return {
    type: 'PLATFORM_PAYMENT',
    title: clip(`Payment received: GymConnect invoice ${input.invoiceNo}`, 150),
    body:
      `Thank you. ${formatRupees(input.totalPaise)} was received for invoice ${input.invoiceNo}. ` +
      `${input.gymName} is on the ${input.planName} plan until ${formatDate(input.periodEnd)}.`,
    data: { gymId: input.gymId, platformInvoiceId: input.invoiceId },
  };
}

export function platformBillingAlert(input: {
  gymId: string;
  gymName: string;
  kind: 'TRIAL_ENDING' | 'ACCESS_ENDING' | 'GRACE_STARTED' | 'READ_ONLY_TOMORROW' | 'READ_ONLY';
  planName: string;
  accessEndsOn: CalendarDate;
  graceEndsOn: CalendarDate;
  daysLeft: number;
}): NotificationContent {
  const days = (n: number) => (n === 1 ? '1 day' : `${n} days`);
  const readOnlyOn = formatDate(input.graceEndsOn);
  const text: Record<typeof input.kind, [string, string]> = {
    TRIAL_ENDING: [
      `Your GymConnect trial ends in ${days(input.daysLeft)}`,
      `The free trial of ${input.gymName} ends on ${formatDate(input.accessEndsOn)}. ` +
        'Choose a plan under Billing to keep everything running.',
    ],
    ACCESS_ENDING: [
      `Your GymConnect plan ends in ${days(input.daysLeft)}`,
      `${input.gymName}'s ${input.planName} plan is paid until ${formatDate(input.accessEndsOn)}. ` +
        'Pay the renewal invoice under Billing to avoid interruption.',
    ],
    GRACE_STARTED: [
      `GymConnect payment overdue for ${input.gymName}`,
      `${input.gymName}'s access ended on ${formatDate(input.accessEndsOn)}. Everything keeps ` +
        `working until ${readOnlyOn}; after that the gym becomes read-only until payment.`,
    ],
    READ_ONLY_TOMORROW: [
      `${input.gymName} becomes read-only tomorrow`,
      `GymConnect payment for ${input.gymName} is still due. From tomorrow staff can only view ` +
        'and export data until the invoice is paid.',
    ],
    READ_ONLY: [
      `${input.gymName} is now read-only`,
      `GymConnect payment for ${input.gymName} is overdue, so the gym is read-only: staff can ` +
        'view and export data, but not make changes. Pay under Billing to restore it. ' +
        'Nothing has been deleted.',
    ],
  };
  const [title, body] = text[input.kind];
  return {
    type: 'PLATFORM_BILLING_ALERT',
    title: clip(title, 150),
    body,
    data: { gymId: input.gymId, alert: input.kind },
  };
}
