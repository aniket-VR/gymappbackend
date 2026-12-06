import type { BillingCycle, PlatformFeature } from '../../generated/prisma/client.js';
import { addDays, type CalendarDate, daysBetween, planEndDate } from '../../utils/dates.js';

// Pure platform-billing rules: what a gym may do on a given day, invoice periods, limits and
// alerts. No database access, so they are unit-tested directly.
//
// A gym's access is never stored as a status. It is worked out from its free trial and its PAID
// invoices, each a "coverage" of calendar days on one tier:
//   TRIAL      today is inside the trial (and no paid period covers it)
//   ACTIVE     today is inside a paid period
//   GRACE      access ended, but at most `graceDays` days ago: everything still works
//   READ_ONLY  after that: reads and exports only, until an invoice is paid

export type AccessStatus = 'TRIAL' | 'ACTIVE' | 'GRACE' | 'READ_ONLY';

export const ACCESS_STATUSES = ['TRIAL', 'ACTIVE', 'GRACE', 'READ_ONLY'] as const;

export const PLATFORM_FEATURES = [
  'REPORTS',
  'REPORT_EXPORT',
  'SELF_CHECK_IN',
  'PUSH_NOTIFICATIONS',
] as const satisfies readonly PlatformFeature[];

export const FEATURE_LABEL: Record<PlatformFeature, string> = {
  REPORTS: 'reports',
  REPORT_EXPORT: 'report downloads (CSV)',
  SELF_CHECK_IN: 'QR self check-in',
  PUSH_NOTIFICATIONS: 'app push notifications',
};

/** A span of days on one tier: the trial, or a paid invoice. */
export interface Coverage {
  planId: string;
  start: CalendarDate;
  end: CalendarDate;
  /** When the invoice was paid; null for the trial (which any paid period overrides). */
  paidAt: Date | null;
  invoiceId: string | null;
}

export interface AccessState {
  status: AccessStatus;
  /** The tier whose limits and features apply (for READ_ONLY: the last one the gym had). */
  planId: string;
  /** The coverage that decides it, or null when the gym never had any up to today. */
  coverage: Coverage | null;
  /** Last day of uninterrupted access from today on (consecutive coverages joined); null if none. */
  accessEndsOn: CalendarDate | null;
  /** Last day of the grace period after accessEndsOn. */
  graceEndsOn: CalendarDate | null;
}

/** Paid periods win over the trial; among paid ones, the most recently paid (an upgrade). */
function priority(a: Coverage, b: Coverage): number {
  const at = a.paidAt?.getTime() ?? -Infinity;
  const bt = b.paidAt?.getTime() ?? -Infinity;
  return bt - at;
}

/** The last day reachable from `end` through coverages that start no later than the next day. */
function joinedEnd(end: CalendarDate, coverages: readonly Coverage[]): CalendarDate {
  let last = end;
  for (;;) {
    const next = coverages.find((c) => c.start <= addDays(last, 1) && c.end > last);
    if (!next) return last;
    last = next.end;
  }
}

export function accessState(
  coverages: readonly Coverage[],
  graceDays: number,
  today: CalendarDate,
  fallbackPlanId: string,
): AccessState {
  // A coverage that ends before it starts (a zero-day trial) never gives access, but its end
  // still starts the grace period.
  const live = coverages.filter((c) => c.start <= today && today <= c.end).sort(priority);
  const current = live[0];
  if (current) {
    const accessEndsOn = joinedEnd(
      live.reduce((max, c) => (c.end > max ? c.end : max), current.end),
      coverages,
    );
    return {
      status: current.paidAt ? 'ACTIVE' : 'TRIAL',
      planId: current.planId,
      coverage: current,
      accessEndsOn,
      graceEndsOn: addDays(accessEndsOn, graceDays),
    };
  }
  // Nothing covers today: the most recent coverage that has ended decides grace.
  const ended = coverages
    .filter((c) => c.end < today)
    .sort((a, b) => (a.end === b.end ? priority(a, b) : a.end < b.end ? 1 : -1));
  const last = ended[0];
  if (!last) {
    return {
      status: 'READ_ONLY',
      planId: fallbackPlanId,
      coverage: null,
      accessEndsOn: null,
      graceEndsOn: null,
    };
  }
  const graceEndsOn = addDays(last.end, graceDays);
  return {
    status: today <= graceEndsOn ? 'GRACE' : 'READ_ONLY',
    planId: last.planId,
    coverage: last,
    accessEndsOn: last.end,
    graceEndsOn,
  };
}

/** What the alert and renewal rules need to know about a gym's access today. */
export type AccessSummary = Pick<AccessState, 'status' | 'accessEndsOn' | 'graceEndsOn'>;

/** Last day of a billing period that starts on `start`. */
export function periodEnd(start: CalendarDate, cycle: BillingCycle): CalendarDate {
  return planEndDate(start, cycle === 'MONTHLY' ? 1 : 12, 'MONTH');
}

/**
 * Where the next paid period starts by default: right after current access when the gym still
 * has access or is in grace (no days lost, none given away), else today.
 */
export function nextPeriodStart(state: AccessSummary, today: CalendarDate): CalendarDate {
  if (state.status === 'READ_ONLY' || state.accessEndsOn === null) return today;
  return addDays(state.accessEndsOn, 1);
}

/** How far before / after today an administrator may start an invoice's period. */
export const PERIOD_START_WINDOW = { pastDays: 31, futureDays: 90 } as const;

/** Last day of the trial for a gym created `today` with `trialDays` free days. */
export const trialEndOn = (today: CalendarDate, trialDays: number): CalendarDate =>
  addDays(today, trialDays - 1);

/** The price of a tier for a cycle, or null when the tier is not sold on that cycle. */
export function priceFor(
  plan: { monthlyPricePaise: number; yearlyPricePaise: number | null },
  cycle: BillingCycle,
): number | null {
  return cycle === 'MONTHLY' ? plan.monthlyPricePaise : plan.yearlyPricePaise;
}

export type LimitName = 'branches' | 'activeMembers' | 'staff';

export interface PlanLimits {
  maxBranches: number | null;
  maxActiveMembers: number | null;
  maxStaff: number | null;
}

export const limitOf = (plan: PlanLimits, limit: LimitName): number | null =>
  limit === 'branches'
    ? plan.maxBranches
    : limit === 'activeMembers'
      ? plan.maxActiveMembers
      : plan.maxStaff;

/** Whether adding `adding` more would go over the limit (null = unlimited). */
export const exceedsLimit = (max: number | null, current: number, adding = 1): boolean =>
  max !== null && current + adding > max;

/** The limits a tier would break with the gym's current usage (for downgrade requests). */
export function limitsExceeded(
  plan: PlanLimits,
  usage: Record<LimitName, number>,
): { limit: LimitName; max: number; current: number }[] {
  return (['branches', 'activeMembers', 'staff'] as const).flatMap((limit) => {
    const max = limitOf(plan, limit);
    return max !== null && usage[limit] > max ? [{ limit, max, current: usage[limit] }] : [];
  });
}

/** Days before access ends on which owners are reminded (when nothing is paid beyond it). */
export const ENDING_ALERT_DAYS = [7, 3, 1] as const;

export type BillingAlertKind =
  'TRIAL_ENDING' | 'ACCESS_ENDING' | 'GRACE_STARTED' | 'READ_ONLY_TOMORROW' | 'READ_ONLY';

export interface BillingAlert {
  kind: BillingAlertKind;
  /** Unique per alert, so reruns of the job never send one twice. */
  dedupeKey: string;
  accessEndsOn: CalendarDate;
  graceEndsOn: CalendarDate;
  daysLeft: number;
}

/** The alert owners should get today, if any. */
export function billingAlert(state: AccessSummary, today: CalendarDate): BillingAlert | null {
  const { accessEndsOn, graceEndsOn } = state;
  if (accessEndsOn === null || graceEndsOn === null) return null;
  const base = { accessEndsOn, graceEndsOn };
  const make = (kind: BillingAlertKind, daysLeft: number): BillingAlert => ({
    ...base,
    kind,
    daysLeft,
    dedupeKey: `billing:${kind}:${accessEndsOn}:${daysLeft}`,
  });
  if (state.status === 'TRIAL' || state.status === 'ACTIVE') {
    const daysLeft = daysBetween(today, accessEndsOn);
    if (!(ENDING_ALERT_DAYS as readonly number[]).includes(daysLeft)) return null;
    return make(state.status === 'TRIAL' ? 'TRIAL_ENDING' : 'ACCESS_ENDING', daysLeft);
  }
  if (state.status === 'GRACE') {
    const daysLeft = daysBetween(today, graceEndsOn);
    if (today === addDays(accessEndsOn, 1)) return make('GRACE_STARTED', daysLeft);
    if (today === graceEndsOn) return make('READ_ONLY_TOMORROW', 0);
    return null;
  }
  return today === addDays(graceEndsOn, 1) ? make('READ_ONLY', 0) : null;
}

/**
 * Whether the worker should issue the next renewal invoice now: the gym's access comes (or last
 * came) from a paid invoice and ends within `noticeDays`, or ended and it is in grace. Trials are
 * never renewed automatically: the owner first picks a tier.
 */
export function renewalDue(
  state: AccessSummary,
  fromPaidInvoice: boolean,
  today: CalendarDate,
  noticeDays: number,
): boolean {
  if (state.status !== 'ACTIVE' && state.status !== 'GRACE') return false;
  if (!fromPaidInvoice || state.accessEndsOn === null) return false;
  return daysBetween(today, state.accessEndsOn) <= noticeDays;
}
