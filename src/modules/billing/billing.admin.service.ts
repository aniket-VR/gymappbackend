import { prisma } from '../../config/database.js';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import {
  switchToGym,
  type TenantDb,
  withPlatformContext,
  withSystemTenant,
} from '../../config/tenancy.js';
import type { BillingCycle } from '../../generated/prisma/client.js';
import { addDays, type CalendarDate, dateString, fromCalendarDate } from '../../utils/dates.js';
import { BadRequestError, ConflictError, NotFoundError } from '../../utils/errors.js';
import { splitInclusiveGst } from '../../utils/money.js';
import { type PaginationMeta, toSkipTake } from '../../utils/pagination.js';
import { findGymById } from '../gyms/gyms.repository.js';
import { Outbox } from '../notifications/notifications.outbox.js';
import * as templates from '../notifications/notifications.templates.js';
import { financialYear } from '../payments/payments.rules.js';
import { loadEntitlement, platformToday } from './billing.entitlement.js';
import * as repository from './billing.repository.js';
import { nextPeriodStart, PERIOD_START_WINDOW, periodEnd, priceFor } from './billing.rules.js';
import {
  cycleNotOffered,
  invoiceNotFound,
  notifyOwners,
  planNotFound,
  requestNotFound,
  usageOf,
} from './billing.service.js';
import {
  type AdminGymBillingData,
  type AdminPlatformInvoiceData,
  type AdminPlatformPlanData,
  type PlanRequestData,
  toAdminPlatformInvoiceData,
  toAdminPlatformPlanData,
  toBillingStatusData,
  toPlanRequestData,
} from './billing.types.js';
import type {
  AdminInvoicesQuery,
  AdminRequestsQuery,
  CreatePlatformPlanBody,
  DeclineRequestBody,
  IssueInvoiceBody,
  RecordInvoicePaymentBody,
  UpdateGymBillingBody,
  UpdatePlatformPlanBody,
  VoidInvoiceBody,
} from './billing.validation.js';

// Platform administrators' billing work (/api/v1/admin, SUPER_ADMIN only): tiers, each gym's
// trial and grace, invoices and their offline payments, and owners' tier-change requests.
// Billing rows are written in the platform context (withPlatformContext); gym owners are told in
// the same transaction, switched to the gym's context.

const gymNotFound = () => new NotFoundError('Gym not found', 'GYM_NOT_FOUND');

const audit = (adminUserId: string | null, fields: Record<string, unknown>, message: string) =>
  logger.info({ audit: true, adminUserId, ...fields }, message);

// ----- Tiers ---------------------------------------------------------------------------------

export async function listPlatformPlans(): Promise<AdminPlatformPlanData[]> {
  return (await repository.listPlans({ onlyPublicActive: false })).map(toAdminPlatformPlanData);
}

const planExists = () =>
  new ConflictError('A plan with this code or name already exists', 'PLATFORM_PLAN_EXISTS');

export async function createPlatformPlan(
  adminUserId: string,
  input: CreatePlatformPlanBody,
): Promise<AdminPlatformPlanData> {
  if (await repository.findPlanByCodeOrName(input.code, input.name)) throw planExists();
  const plan = await repository.createPlan({
    code: input.code,
    name: input.name,
    description: input.description ?? null,
    isPublic: input.isPublic,
    sortOrder: input.sortOrder,
    maxBranches: input.maxBranches,
    maxActiveMembers: input.maxActiveMembers,
    maxStaff: input.maxStaff,
    features: input.features,
    monthlyPricePaise: input.monthlyPricePaise,
    yearlyPricePaise: input.yearlyPricePaise,
    gstRateBps: input.gstRateBps,
  });
  audit(adminUserId, { planId: plan.id, code: plan.code }, 'Platform plan created');
  return toAdminPlatformPlanData(plan);
}

/**
 * Edits a tier. Limits and features apply at once to every gym on it; prices only to invoices
 * issued from now on (issued invoices keep theirs). The trial tier cannot be archived: make
 * another tier the trial tier first.
 */
export async function updatePlatformPlan(
  adminUserId: string,
  planId: string,
  input: UpdatePlatformPlanBody,
): Promise<AdminPlatformPlanData> {
  const plan = await prisma.$transaction(async (tx) => {
    const current = await repository.findPlan(planId, tx);
    if (!current) throw planNotFound();
    const status = input.status ?? current.status;
    const trial = input.isTrialDefault ?? current.isTrialDefault;
    if (trial && status === 'ARCHIVED') {
      throw new ConflictError(
        'The trial plan cannot be archived. Make another plan the trial plan first.',
        'TRIAL_PLAN_ARCHIVED',
      );
    }
    if (input.name !== undefined && input.name !== current.name) {
      const clash = await repository.findPlanByCodeOrName(current.code, input.name, tx);
      if (clash && clash.id !== planId) throw planExists();
    }
    if (input.isTrialDefault && !current.isTrialDefault) await repository.clearTrialDefault(tx);
    const { isTrialDefault, ...rest } = input;
    return repository.updatePlan(
      planId,
      { ...rest, ...(isTrialDefault ? { isTrialDefault: true } : {}) },
      tx,
    );
  });
  audit(adminUserId, { planId, changes: Object.keys(input) }, 'Platform plan updated');
  return toAdminPlatformPlanData(plan);
}

// ----- A gym's subscription ------------------------------------------------------------------

export async function getGymBilling(gymId: string): Promise<AdminGymBillingData> {
  const gym = await findGymById(gymId);
  if (!gym) throw gymNotFound();
  return withSystemTenant(gymId, async (db) => {
    const entitlement = await loadEntitlement(db, gymId);
    const sub = await repository.findPlatformSubscription(db, gymId);
    const usage = await usageOf(db, gymId, entitlement.today);
    return {
      ...toBillingStatusData(entitlement, usage),
      usage,
      gym: { id: gym.id, name: gym.name, status: gym.status },
      trialPlanId: sub?.trialPlanId ?? entitlement.plan.id,
    };
  });
}

/** Extends (or shortens) a gym's trial, or changes its grace days. Audited with the reason. */
export async function updateGymBilling(
  adminUserId: string,
  gymId: string,
  input: UpdateGymBillingBody,
): Promise<AdminGymBillingData> {
  if (!(await findGymById(gymId))) throw gymNotFound();
  await withPlatformContext(async (db) => {
    const sub = await repository.findPlatformSubscription(db, gymId);
    if (!sub) throw gymNotFound();
    if (input.trialEndOn !== undefined) {
      const start = dateString(sub.trialStartOn);
      if (input.trialEndOn < addDays(start, -1) || input.trialEndOn > addDays(start, 366)) {
        throw new BadRequestError(
          `trialEndOn must be between ${addDays(start, -1)} and ${addDays(start, 366)}`,
          'INVALID_TRIAL_END',
        );
      }
    }
    await repository.updatePlatformSubscription(db, gymId, {
      ...(input.trialEndOn !== undefined ? { trialEndOn: fromCalendarDate(input.trialEndOn) } : {}),
      ...(input.graceDays !== undefined ? { graceDays: input.graceDays } : {}),
    });
  });
  audit(
    adminUserId,
    { gymId, trialEndOn: input.trialEndOn, graceDays: input.graceDays, reason: input.reason },
    'Gym platform subscription changed',
  );
  return getGymBilling(gymId);
}

// ----- Invoices ------------------------------------------------------------------------------

export async function listInvoices(
  query: AdminInvoicesQuery,
): Promise<{ data: AdminPlatformInvoiceData[]; meta: PaginationMeta }> {
  const { items, total } = await withPlatformContext((db) =>
    repository.listInvoices(db, {
      gymId: query.gymId,
      status: query.overdue ? 'OPEN' : query.status,
      dueBefore: query.overdue ? platformToday() : undefined,
      ...toSkipTake(query),
    }),
  );
  return {
    data: items.map(toAdminPlatformInvoiceData),
    meta: { page: query.page, pageSize: query.pageSize, total },
  };
}

export async function getInvoice(invoiceId: string): Promise<AdminPlatformInvoiceData> {
  const invoice = await withPlatformContext((db) => repository.findInvoice(db, invoiceId));
  if (!invoice) throw invoiceNotFound();
  return toAdminPlatformInvoiceData(invoice);
}

const invalidPeriodStart = (today: CalendarDate) =>
  new BadRequestError(
    `periodStart must be within ${PERIOD_START_WINDOW.pastDays} days before and ` +
      `${PERIOD_START_WINDOW.futureDays} days after today (${today}). Give periodStart ` +
      'explicitly to start a new tier before current access ends.',
    'INVALID_PERIOD_START',
  );

export interface IssueInvoiceInput {
  planId: string;
  billingCycle: BillingCycle;
  periodStart?: CalendarDate | undefined;
  dueOn?: CalendarDate | undefined;
  discountPaise: number;
  discountReason?: string | undefined;
  planRequestId?: string | undefined;
  autoRenewal: boolean;
}

/**
 * Issues an invoice to a gym inside a platform transaction and tells its owners. Shared by the
 * admin API and the worker's renewals. The caller flushes the outbox after commit.
 */
export async function issueInvoiceIn(
  db: TenantDb,
  outbox: Outbox,
  gymId: string,
  input: IssueInvoiceInput,
  issuedById: string | null,
  today: CalendarDate = platformToday(),
) {
  const gym = await findGymById(gymId, db);
  if (!gym) throw gymNotFound();
  await repository.lockGymBilling(db, gymId);

  const plan = await repository.findPlan(input.planId, db);
  if (!plan) throw planNotFound();
  if (plan.status !== 'ACTIVE') {
    throw new ConflictError('This plan is archived', 'PLATFORM_PLAN_ARCHIVED');
  }
  const listPricePaise = priceFor(plan, input.billingCycle);
  if (listPricePaise === null) throw cycleNotOffered();
  if (input.discountPaise > listPricePaise) {
    throw new BadRequestError('The discount is larger than the price', 'DISCOUNT_TOO_LARGE');
  }

  const entitlement = await loadEntitlement(db, gymId, today);
  const start = input.periodStart ?? nextPeriodStart(entitlement, today);
  if (
    start < addDays(today, -PERIOD_START_WINDOW.pastDays) ||
    start > addDays(today, PERIOD_START_WINDOW.futureDays)
  ) {
    throw invalidPeriodStart(today);
  }
  const dueOn = input.dueOn ?? (start > today ? start : today);
  if (dueOn < today) {
    throw new BadRequestError('dueOn must not be in the past', 'INVALID_DUE_DATE');
  }

  if (input.planRequestId) {
    const request = await repository.findRequest(db, input.planRequestId, gymId);
    if (!request) throw requestNotFound();
    if (request.status !== 'OPEN') {
      throw new ConflictError('This request is no longer open', 'PLAN_REQUEST_CLOSED');
    }
  }

  const year = financialYear(today);
  const number = await repository.nextInvoiceNumber(db, year);
  const totalPaise = listPricePaise - input.discountPaise;
  const gst = splitInclusiveGst(totalPaise, plan.gstRateBps);
  const end = periodEnd(start, input.billingCycle);
  const invoice = await repository.createInvoice(db, {
    gymId,
    planId: plan.id,
    planName: plan.name,
    billingCycle: input.billingCycle,
    periodStart: fromCalendarDate(start),
    periodEnd: fromCalendarDate(end),
    financialYear: year,
    invoiceNumber: number,
    invoiceNo: `${env.PLATFORM_INVOICE_PREFIX}/${year}/${String(number).padStart(5, '0')}`,
    listPricePaise,
    discountPaise: input.discountPaise,
    discountReason: input.discountPaise > 0 ? (input.discountReason ?? null) : null,
    totalPaise,
    gstRateBps: plan.gstRateBps,
    taxablePaise: gst.basePaise,
    gstPaise: gst.gstPaise,
    sellerName: env.PLATFORM_LEGAL_NAME,
    sellerGstin: env.PLATFORM_GSTIN ?? null,
    buyerName: gym.legalName ?? gym.name,
    buyerGstin: gym.gstin,
    issuedOn: fromCalendarDate(today),
    dueOn: fromCalendarDate(dueOn),
    autoRenewal: input.autoRenewal,
    issuedById,
  });
  if (input.planRequestId) {
    await repository.closeRequest(db, input.planRequestId, {
      status: 'FULFILLED',
      handledById: issuedById,
      invoiceId: invoice.id,
    });
  }

  const gymDb = await switchToGym(db, gymId);
  await notifyOwners(
    gymDb,
    outbox,
    gymId,
    templates.platformInvoice({
      gymId,
      gymName: gym.name,
      invoiceId: invoice.id,
      invoiceNo: invoice.invoiceNo,
      planName: plan.name,
      periodStart: start,
      periodEnd: end,
      totalPaise,
      dueOn,
    }),
  );
  return invoice;
}

export async function issueInvoice(
  adminUserId: string,
  gymId: string,
  input: IssueInvoiceBody,
): Promise<AdminPlatformInvoiceData> {
  const outbox = new Outbox();
  const invoice = await withPlatformContext((db) =>
    issueInvoiceIn(db, outbox, gymId, { ...input, autoRenewal: false }, adminUserId),
  );
  outbox.flush();
  audit(
    adminUserId,
    { gymId, invoiceId: invoice.id, invoiceNo: invoice.invoiceNo, totalPaise: invoice.totalPaise },
    'Platform invoice issued',
  );
  return toAdminPlatformInvoiceData(invoice);
}

/**
 * Records the offline payment of an invoice (always the full amount). From then on the paid
 * period gives the gym its tier; a read-only gym is writable again at once.
 */
export async function recordPayment(
  adminUserId: string,
  invoiceId: string,
  input: RecordInvoicePaymentBody,
): Promise<AdminPlatformInvoiceData> {
  const outbox = new Outbox();
  const today = platformToday();
  const paidOn = input.paidOn ?? today;
  const invoice = await withPlatformContext(async (db) => {
    await repository.lockInvoice(db, invoiceId);
    const current = await repository.findInvoice(db, invoiceId);
    if (!current) throw invoiceNotFound();
    if (current.status !== 'OPEN') {
      throw new ConflictError(
        `This invoice is ${current.status.toLowerCase()}`,
        'INVOICE_NOT_OPEN',
      );
    }
    const earliest = addDays(dateString(current.issuedOn), -PERIOD_START_WINDOW.pastDays);
    if (paidOn > today || paidOn < earliest) {
      throw new BadRequestError(
        `paidOn must be between ${earliest} and today (${today})`,
        'INVALID_PAID_ON',
      );
    }
    const paid = await repository.updateInvoice(db, invoiceId, {
      status: 'PAID',
      paidOn: fromCalendarDate(paidOn),
      paidAt: new Date(),
      paymentMethod: input.method,
      paymentReference: input.reference ?? null,
      paymentRecordedById: adminUserId,
    });
    const gymDb = await switchToGym(db, paid.gymId);
    await notifyOwners(
      gymDb,
      outbox,
      paid.gymId,
      templates.platformPayment({
        gymId: paid.gymId,
        gymName: paid.gym.name,
        invoiceId: paid.id,
        invoiceNo: paid.invoiceNo,
        planName: paid.planName,
        totalPaise: paid.totalPaise,
        periodEnd: dateString(paid.periodEnd),
      }),
    );
    return paid;
  });
  outbox.flush();
  audit(
    adminUserId,
    { invoiceId, gymId: invoice.gymId, method: input.method, paidOn },
    'Platform invoice paid',
  );
  return toAdminPlatformInvoiceData(invoice);
}

/**
 * Voids an invoice issued by mistake. Voiding a PAID invoice also takes away the access it gave
 * (any refund is settled offline).
 */
export async function voidInvoice(
  adminUserId: string,
  invoiceId: string,
  input: VoidInvoiceBody,
): Promise<AdminPlatformInvoiceData> {
  const invoice = await withPlatformContext(async (db) => {
    await repository.lockInvoice(db, invoiceId);
    const current = await repository.findInvoice(db, invoiceId);
    if (!current) throw invoiceNotFound();
    if (current.status === 'VOID') {
      throw new ConflictError('This invoice is already void', 'INVOICE_ALREADY_VOID');
    }
    return repository.updateInvoice(db, invoiceId, {
      status: 'VOID',
      voidedAt: new Date(),
      voidedById: adminUserId,
      voidReason: input.reason,
    });
  });
  audit(
    adminUserId,
    { invoiceId, gymId: invoice.gymId, reason: input.reason },
    'Platform invoice voided',
  );
  return toAdminPlatformInvoiceData(invoice);
}

// ----- Tier change requests ------------------------------------------------------------------

export async function listRequests(
  query: AdminRequestsQuery,
): Promise<{ data: PlanRequestData[]; meta: PaginationMeta }> {
  const { items, total } = await withPlatformContext((db) =>
    repository.listRequests(db, { gymId: query.gymId, status: query.status, ...toSkipTake(query) }),
  );
  return {
    data: items.map(toPlanRequestData),
    meta: { page: query.page, pageSize: query.pageSize, total },
  };
}

export async function declineRequest(
  adminUserId: string,
  requestId: string,
  input: DeclineRequestBody,
): Promise<PlanRequestData> {
  const request = await withPlatformContext(async (db) => {
    const current = await repository.findRequest(db, requestId);
    if (!current) throw requestNotFound();
    const closed = await repository.closeRequest(db, requestId, {
      status: 'DECLINED',
      handledById: adminUserId,
      declineReason: input.reason,
    });
    if (!closed) {
      throw new ConflictError('This request is no longer open', 'PLAN_REQUEST_CLOSED');
    }
    return repository.findRequest(db, requestId);
  });
  if (!request) throw requestNotFound();
  audit(adminUserId, { requestId, gymId: request.gymId }, 'Platform plan request declined');
  return toPlanRequestData(request);
}
