import { type TenantDb, withTenant } from '../../config/tenancy.js';
import type { TenantContext } from '../../middlewares/requireGymPermission.js';
import {
  addDays,
  dateString,
  daysBetween,
  fromCalendarDate,
  planEndDate,
  todayIn,
} from '../../utils/dates.js';
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from '../../utils/errors.js';
import { type PaginationMeta, toSkipTake } from '../../utils/pagination.js';
import { lockMember } from '../members/members.repository.js';
import {
  assertBranchInScope,
  isMemberVisible,
  loadOpenBranch,
  loadVisibleMember,
} from '../members/members.service.js';
import { findPlan } from '../plans/plans.repository.js';
import { assertDiscountAllowed } from './subscriptions.guards.js';
import * as subscriptionsRepository from './subscriptions.repository.js';
import type { SubscriptionWithDetails } from './subscriptions.repository.js';
import { freezeUsage, rangeDays, rangesOverlap } from './subscriptions.rules.js';
import { type SubscriptionData, toSubscriptionData } from './subscriptions.types.js';
import {
  type CancelBody,
  type FreezeBody,
  type ListSubscriptionsQuery,
  type SellSubscriptionBody,
  START_DATE_WINDOW,
} from './subscriptions.validation.js';
import { assertWithinLimit } from '../billing/billing.entitlement.js';
import { countActiveMembers, isActiveMember } from '../billing/billing.repository.js';

const subscriptionNotFound = () =>
  new NotFoundError('Subscription not found', 'SUBSCRIPTION_NOT_FOUND');
const invalid = (path: string, message: string) =>
  new ValidationError([{ location: 'body', path, message }]);

/**
 * Loads a subscription of a member the caller may see, after locking that member's row: every
 * change to a member's subscriptions runs under this lock, so they cannot interleave.
 */
async function loadForChange(
  db: TenantDb,
  tenant: TenantContext,
  subscriptionId: string,
): Promise<SubscriptionWithDetails> {
  const first = await subscriptionsRepository.findSubscription(db, tenant.gymId, subscriptionId);
  if (!first || !isMemberVisible(tenant, first.member.homeBranchId)) throw subscriptionNotFound();
  await lockMember(db, tenant.gymId, first.memberId);
  const sub = await subscriptionsRepository.findSubscription(db, tenant.gymId, subscriptionId);
  if (!sub) throw subscriptionNotFound();
  if (sub.cancelledAt) {
    throw new ConflictError('This subscription was cancelled', 'SUBSCRIPTION_CANCELLED');
  }
  return sub;
}

/** The member's later live subscriptions (queued renewals), which move with this one's end. */
async function laterSubscriptions(db: TenantDb, gymId: string, sub: SubscriptionWithDetails) {
  const start = dateString(sub.startDate);
  const live = await subscriptionsRepository.liveSubscriptionsOf(db, gymId, sub.memberId);
  return live.filter((s) => s.id !== sub.id && s.startDate > start);
}

async function reload(db: TenantDb, gymId: string, subscriptionId: string) {
  const sub = await subscriptionsRepository.findSubscription(db, gymId, subscriptionId);
  if (!sub) throw subscriptionNotFound();
  return toSubscriptionData(sub);
}

// ----- Use cases ------------------------------------------------------------------------------

export async function listMemberSubscriptions(
  tenant: TenantContext,
  memberId: string,
  query: ListSubscriptionsQuery,
): Promise<{ data: SubscriptionData[]; meta: PaginationMeta }> {
  const { items, total } = await withTenant(tenant, async (db) => {
    await loadVisibleMember(db, tenant, memberId);
    return subscriptionsRepository.listMemberSubscriptions(
      db,
      tenant.gymId,
      memberId,
      toSkipTake(query),
    );
  });
  return {
    data: items.map(toSubscriptionData),
    meta: { page: query.page, pageSize: query.pageSize, total },
  };
}

export async function getSubscription(
  tenant: TenantContext,
  subscriptionId: string,
): Promise<SubscriptionData> {
  const sub = await withTenant(tenant, (db) =>
    subscriptionsRepository.findSubscription(db, tenant.gymId, subscriptionId),
  );
  if (!sub || !isMemberVisible(tenant, sub.member.homeBranchId)) throw subscriptionNotFound();
  return toSubscriptionData(sub);
}

/**
 * Sells a plan to a member. The plan's terms are copied, the admission fee is added on the
 * member's first subscription, and the dates may not overlap another live subscription.
 * Without a start date this is a renewal: it starts the day after the current one ends.
 */
export async function sellSubscription(
  tenant: TenantContext,
  memberId: string,
  input: SellSubscriptionBody,
): Promise<SubscriptionData> {
  return withTenant(tenant, async (db) => {
    await lockMember(db, tenant.gymId, memberId);
    const member = await loadVisibleMember(db, tenant, memberId);
    if (member.status === 'ARCHIVED') {
      throw new ConflictError('Restore the member before selling a plan', 'MEMBER_ARCHIVED');
    }

    const branchId = input.branchId ?? member.homeBranchId;
    assertBranchInScope(tenant, branchId);
    const branch = await loadOpenBranch(db, tenant.gymId, branchId);

    const plan = await findPlan(db, tenant.gymId, input.planId);
    if (!plan) throw new NotFoundError('Membership plan not found', 'PLAN_NOT_FOUND');
    if (plan.status !== 'ACTIVE') {
      throw new ConflictError('This plan is archived and no longer sold', 'PLAN_ARCHIVED');
    }
    if (plan.branches.length > 0 && !plan.branches.some((b) => b.branchId === branchId)) {
      throw new BadRequestError(
        'This plan is not valid at the selling branch',
        'PLAN_NOT_VALID_AT_BRANCH',
      );
    }

    const today = todayIn(branch.timezone);
    const live = await subscriptionsRepository.liveSubscriptionsOf(db, tenant.gymId, memberId);
    const lastEnd = live.reduce<string | null>(
      (max, s) => (!max || s.endDate > max ? s.endDate : max),
      null,
    );
    const startDate =
      input.startDate ?? (lastEnd && lastEnd >= today ? addDays(lastEnd, 1) : today);
    if (
      startDate < addDays(today, -START_DATE_WINDOW.pastDays) ||
      startDate > addDays(today, START_DATE_WINDOW.futureDays)
    ) {
      throw invalid(
        'startDate',
        `must be within ${START_DATE_WINDOW.pastDays} days before and ` +
          `${START_DATE_WINDOW.futureDays} days after today (${today})`,
      );
    }
    const endDate = planEndDate(startDate, plan.durationValue, plan.durationUnit);
    const clash = live.find((s) => rangesOverlap(s, { startDate, endDate }));
    if (clash) {
      throw new ConflictError(
        `The member already has a subscription from ${clash.startDate} to ${clash.endDate}`,
        'SUBSCRIPTION_OVERLAP',
      );
    }

    // A member without a current or upcoming plan becomes an active member: platform tier limit.
    if (!(await isActiveMember(db, tenant.gymId, memberId, today))) {
      await assertWithinLimit(db, tenant.gymId, 'activeMembers', () =>
        countActiveMembers(db, tenant.gymId, today),
      );
    }

    const admissionFeePaise = live.length === 0 ? plan.admissionFeePaise : 0;
    const grossPaise = plan.pricePaise + admissionFeePaise;
    assertDiscountAllowed(tenant, grossPaise, input.discountPaise);

    const { id } = await subscriptionsRepository.createSubscription(db, {
      gymId: tenant.gymId,
      memberId,
      planId: plan.id,
      branchId,
      planName: plan.name,
      durationValue: plan.durationValue,
      durationUnit: plan.durationUnit,
      sessionLimit: plan.sessionLimit,
      ptSessionsIncluded: plan.ptSessionsIncluded,
      freezeDaysAllowed: plan.freezeDaysAllowed,
      freezeCountAllowed: plan.freezeCountAllowed,
      allowedBranchIds: plan.branches.map((b) => b.branchId),
      pricePaise: plan.pricePaise,
      admissionFeePaise,
      discountPaise: input.discountPaise,
      discountReason: input.discountPaise > 0 ? (input.discountReason ?? null) : null,
      totalPaise: grossPaise - input.discountPaise,
      gstRateBps: plan.gstRateBps,
      startDate: fromCalendarDate(startDate),
      baseEndDate: fromCalendarDate(endDate),
      endDate: fromCalendarDate(endDate),
      soldById: tenant.userId,
    });
    return reload(db, tenant.gymId, id);
  });
}

/**
 * Pauses a running subscription for `days` days from `startDate` (default today). Its end date,
 * and any queued renewals, move later by the same number of days.
 */
export async function freezeSubscription(
  tenant: TenantContext,
  subscriptionId: string,
  input: FreezeBody,
): Promise<SubscriptionData> {
  return withTenant(tenant, async (db) => {
    const sub = await loadForChange(db, tenant, subscriptionId);
    const today = todayIn(sub.branch.timezone);
    const subStart = dateString(sub.startDate);
    const subEnd = dateString(sub.endDate);
    if (subStart > today) {
      throw new ConflictError(
        'A subscription can be frozen once it has started',
        'SUBSCRIPTION_NOT_STARTED',
      );
    }
    if (subEnd < today)
      throw new ConflictError('This subscription has ended', 'SUBSCRIPTION_ENDED');

    const startDate = input.startDate ?? today;
    if (startDate < today) throw invalid('startDate', 'a freeze cannot start in the past');
    if (startDate > subEnd) {
      throw invalid('startDate', `must be on or before the subscription's last day (${subEnd})`);
    }

    if (sub.freezeCountAllowed === 0) {
      throw new ConflictError('This plan does not allow freezing', 'FREEZE_NOT_ALLOWED');
    }
    const existing = sub.freezes.map((f) => ({
      startDate: dateString(f.startDate),
      endDate: dateString(f.endDate),
    }));
    const usage = freezeUsage(existing);
    if (
      usage.countUsed + 1 > sub.freezeCountAllowed ||
      usage.daysUsed + input.days > sub.freezeDaysAllowed
    ) {
      throw new ConflictError(
        `Freeze allowance left: ${sub.freezeDaysAllowed - usage.daysUsed} days, ` +
          `${sub.freezeCountAllowed - usage.countUsed} freezes`,
        'FREEZE_ALLOWANCE_EXCEEDED',
      );
    }
    const freeze = { startDate, endDate: addDays(startDate, input.days - 1) };
    if (existing.some((f) => rangesOverlap(f, freeze))) {
      throw new ConflictError('This overlaps another freeze', 'FREEZE_OVERLAP');
    }

    // Move queued renewals first (latest first), then extend this one, so nothing overlaps.
    const later = await laterSubscriptions(db, tenant.gymId, sub);
    await subscriptionsRepository.shiftSubscriptions(
      db,
      tenant.gymId,
      later.map((s) => s.id).reverse(),
      input.days,
    );
    await subscriptionsRepository.extendSubscription(db, tenant.gymId, sub.id, input.days);
    await subscriptionsRepository.createFreeze(db, {
      gymId: tenant.gymId,
      subscriptionId: sub.id,
      startDate: fromCalendarDate(freeze.startDate),
      endDate: fromCalendarDate(freeze.endDate),
      reason: input.reason ?? null,
      createdById: tenant.userId,
    });
    return reload(db, tenant.gymId, sub.id);
  });
}

/**
 * Ends a freeze early: a scheduled freeze is removed; a running one ends yesterday (so the member
 * is active today). The unused days are returned to the allowance and taken off the end date.
 */
export async function endFreeze(
  tenant: TenantContext,
  subscriptionId: string,
  freezeId: string,
): Promise<SubscriptionData> {
  return withTenant(tenant, async (db) => {
    const sub = await loadForChange(db, tenant, subscriptionId);
    const freeze = sub.freezes.find((f) => f.id === freezeId);
    if (!freeze) throw new NotFoundError('Freeze not found', 'FREEZE_NOT_FOUND');

    const today = todayIn(sub.branch.timezone);
    const range = { startDate: dateString(freeze.startDate), endDate: dateString(freeze.endDate) };
    if (range.endDate < today) {
      throw new ConflictError('This freeze has already ended', 'FREEZE_ALREADY_ENDED');
    }

    let unusedDays: number;
    if (range.startDate >= today) {
      unusedDays = rangeDays(range);
      await subscriptionsRepository.deleteFreeze(db, tenant.gymId, freeze.id);
    } else {
      const newEnd = addDays(today, -1);
      unusedDays = daysBetween(newEnd, range.endDate);
      await subscriptionsRepository.shortenFreeze(
        db,
        tenant.gymId,
        freeze.id,
        fromCalendarDate(newEnd),
      );
    }

    // Shorten this one first, then pull queued renewals back (earliest first).
    const later = await laterSubscriptions(db, tenant.gymId, sub);
    await subscriptionsRepository.extendSubscription(db, tenant.gymId, sub.id, -unusedDays);
    await subscriptionsRepository.shiftSubscriptions(
      db,
      tenant.gymId,
      later.map((s) => s.id),
      -unusedDays,
    );
    return reload(db, tenant.gymId, sub.id);
  });
}

/** Cancels a subscription that has not ended. Refunds are recorded with payments (Phase 8). */
export async function cancelSubscription(
  tenant: TenantContext,
  subscriptionId: string,
  input: CancelBody,
): Promise<SubscriptionData> {
  return withTenant(tenant, async (db) => {
    const sub = await loadForChange(db, tenant, subscriptionId);
    if (dateString(sub.endDate) < todayIn(sub.branch.timezone)) {
      throw new ConflictError('This subscription has already ended', 'SUBSCRIPTION_ENDED');
    }
    await subscriptionsRepository.updateSubscription(db, tenant.gymId, sub.id, {
      cancelledAt: new Date(),
      cancelledById: tenant.userId,
      cancelReason: input.reason,
    });
    return reload(db, tenant.gymId, sub.id);
  });
}
