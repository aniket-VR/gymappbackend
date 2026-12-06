import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { type TenantDb, withTenant } from '../../config/tenancy.js';
import type { TenantContext } from '../../middlewares/requireGymPermission.js';
import { type CalendarDate, fromCalendarDate } from '../../utils/dates.js';
import { AppError, BadRequestError, ConflictError, NotFoundError } from '../../utils/errors.js';
import { type PaginationMeta, toSkipTake } from '../../utils/pagination.js';
import type { Outbox } from '../notifications/notifications.outbox.js';
import { hasPermission } from '../roles/roles.permissions.js';
import type { NotificationContent } from '../notifications/notifications.templates.js';
import { type Entitlement, platformToday } from './billing.entitlement.js';
import * as repository from './billing.repository.js';
import { type LimitName, limitsExceeded, priceFor, trialEndOn } from './billing.rules.js';
import {
  type BillingStatusData,
  type PlanRequestData,
  type PlatformInvoiceData,
  type PlatformPlanData,
  toBillingStatusData,
  toPlanRequestData,
  toPlatformInvoiceData,
  toPlatformPlanData,
} from './billing.types.js';
import type { GymInvoicesQuery, GymRequestsQuery, PlanRequestBody } from './billing.validation.js';

// The gym's side of its GymConnect subscription (/gyms/:gymId/billing): status and usage, the
// tiers on offer, its invoices, and requests to change tier. Invoices are issued and marked
// paid only by platform administrators (billing.admin.service.ts).

export const invoiceNotFound = () =>
  new NotFoundError('Invoice not found', 'PLATFORM_INVOICE_NOT_FOUND');
export const planNotFound = () => new NotFoundError('Plan not found', 'PLATFORM_PLAN_NOT_FOUND');
export const requestNotFound = () =>
  new NotFoundError('Plan change request not found', 'PLAN_REQUEST_NOT_FOUND');
export const cycleNotOffered = () =>
  new BadRequestError('This plan is not sold on that billing cycle', 'CYCLE_NOT_OFFERED');

/**
 * Starts a new gym's free trial on the trial tier. Runs in the gym-creation transaction (gym
 * context), so a gym never exists without its billing row.
 */
export async function startTrial(db: TenantDb, gymId: string): Promise<void> {
  const plan = await repository.findTrialPlan(db);
  if (!plan) {
    // The migration seeds one and the admin API cannot remove the last one.
    throw new Error('No trial platform plan is configured (platform_plans.is_trial_default)');
  }
  const today = platformToday();
  await repository.createPlatformSubscription(db, {
    gymId,
    trialPlanId: plan.id,
    trialStartOn: fromCalendarDate(today),
    trialEndOn: fromCalendarDate(trialEndOn(today, env.PLATFORM_TRIAL_DAYS)),
    graceDays: env.PLATFORM_GRACE_DAYS,
  });
}

/** What counts against a tier's limits, right now. */
export async function usageOf(
  db: TenantDb,
  gymId: string,
  today: CalendarDate,
): Promise<Record<LimitName, number>> {
  return {
    branches: await repository.countActiveBranches(db, gymId),
    activeMembers: await repository.countActiveMembers(db, gymId, today),
    staff: await repository.countActiveStaff(db, gymId),
  };
}

/** Notifies the gym's active owners. `db` must be in the gym's context. */
export async function notifyOwners(
  db: TenantDb,
  outbox: Outbox,
  gymId: string,
  content: NotificationContent,
  dedupeKey?: string,
): Promise<void> {
  for (const owner of await repository.listOwnerUserIds(db, gymId)) {
    await outbox.notify(db, {
      gymId,
      userId: owner.userId,
      content,
      ...(dedupeKey ? { dedupeKey } : {}),
    });
  }
}

export async function getBillingStatus(
  tenant: TenantContext,
  entitlement: Entitlement,
): Promise<BillingStatusData> {
  // Usage (e.g. how many members are active) is business data: OWNER and MANAGER only.
  const usage = hasPermission(tenant.role, 'billing:read')
    ? await withTenant(tenant, (db) => usageOf(db, tenant.gymId, entitlement.today))
    : null;
  return toBillingStatusData(entitlement, usage);
}

/** Tiers a gym can ask for (public, on sale). */
export async function listAvailablePlans(): Promise<PlatformPlanData[]> {
  return (await repository.listPlans({ onlyPublicActive: true })).map(toPlatformPlanData);
}

export async function listInvoices(
  tenant: TenantContext,
  query: GymInvoicesQuery,
): Promise<{ data: PlatformInvoiceData[]; meta: PaginationMeta }> {
  const { items, total } = await withTenant(tenant, (db) =>
    repository.listInvoices(db, {
      gymId: tenant.gymId,
      status: query.status,
      ...toSkipTake(query),
    }),
  );
  return {
    data: items.map(toPlatformInvoiceData),
    meta: { page: query.page, pageSize: query.pageSize, total },
  };
}

export async function getInvoice(
  tenant: TenantContext,
  invoiceId: string,
): Promise<PlatformInvoiceData> {
  const invoice = await withTenant(tenant, (db) =>
    repository.findInvoice(db, invoiceId, tenant.gymId),
  );
  if (!invoice) throw invoiceNotFound();
  return toPlatformInvoiceData(invoice);
}

export async function listRequests(
  tenant: TenantContext,
  query: GymRequestsQuery,
): Promise<{ data: PlanRequestData[]; meta: PaginationMeta }> {
  const { items, total } = await withTenant(tenant, (db) =>
    repository.listRequests(db, {
      gymId: tenant.gymId,
      status: query.status,
      ...toSkipTake(query),
    }),
  );
  return {
    data: items.map(toPlanRequestData),
    meta: { page: query.page, pageSize: query.pageSize, total },
  };
}

/**
 * Asks the platform for another tier or billing cycle. One open request at a time; a tier the
 * gym has already outgrown is refused (409 PLAN_TOO_SMALL, with the limits in `details`).
 */
export async function requestPlanChange(
  tenant: TenantContext,
  input: PlanRequestBody,
): Promise<PlanRequestData> {
  const request = await withTenant(tenant, async (db) => {
    const plan = await repository.findPlan(input.planId, db);
    if (!plan || plan.status !== 'ACTIVE' || !plan.isPublic) throw planNotFound();
    if (priceFor(plan, input.billingCycle) === null) throw cycleNotOffered();

    await repository.lockGymBilling(db, tenant.gymId);
    if (await repository.findOpenRequest(db, tenant.gymId)) {
      throw new ConflictError(
        'There is already an open plan change request. Cancel it first.',
        'PLAN_REQUEST_OPEN',
      );
    }
    const exceeded = limitsExceeded(plan, await usageOf(db, tenant.gymId, platformToday()));
    if (exceeded.length > 0) {
      throw new AppError(
        409,
        'PLAN_TOO_SMALL',
        `The ${plan.name} plan is below what the gym already uses. Reduce usage first.`,
        exceeded,
      );
    }
    return repository.createRequest(db, {
      gymId: tenant.gymId,
      planId: plan.id,
      billingCycle: input.billingCycle,
      note: input.note ?? null,
      requestedById: tenant.userId,
    });
  });
  logger.info(
    { audit: true, gymId: tenant.gymId, userId: tenant.userId, requestId: request.id },
    'Platform plan change requested',
  );
  return toPlanRequestData(request);
}

export async function cancelRequest(
  tenant: TenantContext,
  requestId: string,
): Promise<PlanRequestData> {
  return withTenant(tenant, async (db) => {
    const request = await repository.findRequest(db, requestId, tenant.gymId);
    if (!request) throw requestNotFound();
    const closed = await repository.closeRequest(db, requestId, {
      status: 'CANCELLED',
      handledById: tenant.userId,
    });
    if (!closed) {
      throw new ConflictError('This request is no longer open', 'PLAN_REQUEST_CLOSED');
    }
    const updated = await repository.findRequest(db, requestId, tenant.gymId);
    if (!updated) throw requestNotFound();
    return toPlanRequestData(updated);
  });
}
