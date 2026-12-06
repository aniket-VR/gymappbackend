import { env } from '../../config/env.js';
import type { TenantDb } from '../../config/tenancy.js';
import type { PlatformFeature, PlatformPlan } from '../../generated/prisma/client.js';
import { addDays, type CalendarDate, dateString, todayIn } from '../../utils/dates.js';
import { AppError, ForbiddenError, PaymentRequiredError } from '../../utils/errors.js';
import * as repository from './billing.repository.js';
import {
  type AccessStatus,
  accessState,
  type Coverage,
  exceedsLimit,
  FEATURE_LABEL,
  type LimitName,
  limitOf,
} from './billing.rules.js';

/** Today in the platform's billing time zone. */
export const platformToday = (now: Date = new Date()): CalendarDate =>
  todayIn(env.PLATFORM_TIMEZONE, now);

export interface EntitlementPlan {
  id: string;
  code: string;
  name: string;
  maxBranches: number | null;
  maxActiveMembers: number | null;
  maxStaff: number | null;
  features: PlatformFeature[];
}

/** What a gym may do today under its platform subscription. */
export interface Entitlement {
  gymId: string;
  today: CalendarDate;
  status: AccessStatus;
  readOnly: boolean;
  plan: EntitlementPlan;
  trialStartOn: CalendarDate;
  trialEndOn: CalendarDate;
  graceDays: number;
  /** Last day of uninterrupted access (null when the gym never had any). */
  accessEndsOn: CalendarDate | null;
  graceEndsOn: CalendarDate | null;
  /** First read-only day (today when already read-only without any history). */
  readOnlyFrom: CalendarDate;
  /** The paid invoice that gives (in GRACE / READ_ONLY: last gave) access; null for the trial. */
  invoiceId: string | null;
}

const toPlan = (plan: PlatformPlan): EntitlementPlan => ({
  id: plan.id,
  code: plan.code,
  name: plan.name,
  maxBranches: plan.maxBranches,
  maxActiveMembers: plan.maxActiveMembers,
  maxStaff: plan.maxStaff,
  features: plan.features,
});

type PaidRow = Awaited<ReturnType<typeof repository.paidCoverage>>[number];
const coverageOf = (row: PaidRow): Coverage => ({
  planId: row.planId,
  start: dateString(row.periodStart),
  end: dateString(row.periodEnd),
  paidAt: row.paidAt,
  invoiceId: row.id,
});

/**
 * Works out a gym's entitlement from its trial and paid invoices. Runs in the gym's tenant
 * context (or a system context for the gym).
 */
export async function loadEntitlement(
  db: TenantDb,
  gymId: string,
  today: CalendarDate = platformToday(),
): Promise<Entitlement> {
  const sub = await repository.findPlatformSubscription(db, gymId);
  if (!sub) throw new Error(`Gym ${gymId} has no platform subscription row`);

  // Only invoices that can still matter: ending within the grace window or later.
  const since = addDays(today, -(sub.graceDays + 1));
  const paid = await repository.paidCoverage(db, gymId, since);
  const plans = new Map<string, PlatformPlan>([[sub.trialPlanId, sub.trialPlan]]);
  for (const row of paid) plans.set(row.planId, row.plan);
  const trial: Coverage = {
    planId: sub.trialPlanId,
    start: dateString(sub.trialStartOn),
    end: dateString(sub.trialEndOn),
    paidAt: null,
    invoiceId: null,
  };
  const coverages = [trial, ...paid.map(coverageOf)];
  let state = accessState(coverages, sub.graceDays, today, sub.trialPlanId);
  if (state.status === 'READ_ONLY') {
    // Long lapsed: show the last tier the gym paid for, if it ever did.
    const last = await repository.lastPaidBefore(db, gymId, since);
    if (last) {
      plans.set(last.planId, last.plan);
      state = accessState([...coverages, coverageOf(last)], sub.graceDays, today, sub.trialPlanId);
    }
  }
  const plan = plans.get(state.planId) ?? sub.trialPlan;
  return {
    gymId,
    today,
    status: state.status,
    readOnly: state.status === 'READ_ONLY',
    plan: toPlan(plan),
    trialStartOn: trial.start,
    trialEndOn: trial.end,
    graceDays: sub.graceDays,
    accessEndsOn: state.accessEndsOn,
    graceEndsOn: state.graceEndsOn,
    readOnlyFrom: state.graceEndsOn ? addDays(state.graceEndsOn, 1) : today,
    invoiceId: state.coverage?.invoiceId ?? null,
  };
}

export const readOnlyError = () =>
  new PaymentRequiredError(
    "This gym's GymConnect subscription has lapsed, so the gym is read-only. " +
      'The owner can renew under Billing.',
    'SUBSCRIPTION_READ_ONLY',
  );

export function assertWritable(entitlement: Entitlement): void {
  if (entitlement.readOnly) throw readOnlyError();
}

export const hasFeature = (entitlement: Entitlement, feature: PlatformFeature): boolean =>
  entitlement.plan.features.includes(feature);

export function assertFeature(entitlement: Entitlement, feature: PlatformFeature): void {
  if (!hasFeature(entitlement, feature)) {
    throw new ForbiddenError(
      `The ${entitlement.plan.name} plan does not include ${FEATURE_LABEL[feature]}. ` +
        'Upgrade under Billing.',
      'FEATURE_NOT_IN_PLAN',
    );
  }
}

const LIMIT_LABEL: Record<LimitName, string> = {
  branches: 'active branches',
  activeMembers: 'active members',
  staff: 'active staff',
};

/** 403 PLAN_LIMIT_REACHED, with `details: [{ limit, max, current }]`. */
export class PlanLimitError extends AppError {
  constructor(planName: string, limit: LimitName, max: number, current: number) {
    super(
      403,
      'PLAN_LIMIT_REACHED',
      `The ${planName} plan allows up to ${max} ${LIMIT_LABEL[limit]} (you have ${current}). ` +
        'Upgrade under Billing.',
      [{ limit, max, current }],
    );
  }
}

/**
 * Refuses a change that would take the gym over one of its tier's limits. Call it inside the
 * transaction that makes the change: it locks the limit for the gym first, so concurrent
 * requests cannot both take the last free slot, then counts.
 */
export async function assertWithinLimit(
  db: TenantDb,
  gymId: string,
  limit: LimitName,
  count: () => Promise<number>,
): Promise<void> {
  const entitlement = await loadEntitlement(db, gymId);
  const max = limitOf(entitlement.plan, limit);
  if (max === null) return;
  await repository.lockLimit(db, gymId, limit);
  const current = await count();
  if (exceedsLimit(max, current)) {
    throw new PlanLimitError(entitlement.plan.name, limit, max, current);
  }
}
