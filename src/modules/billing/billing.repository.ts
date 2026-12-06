import { type Db, prisma } from '../../config/database.js';
import type { TenantDb } from '../../config/tenancy.js';
import type {
  PlatformInvoiceStatus,
  PlatformPlanRequestStatus,
  Prisma,
} from '../../generated/prisma/client.js';
import { type CalendarDate, fromCalendarDate } from '../../utils/dates.js';
import type { LimitName } from './billing.rules.js';

// Platform billing data. `platform_plans` is a platform catalog without RLS (like `gyms`); the
// other platform_* tables are under RLS: a gym context sees its own rows (read-only for trials
// and invoices), the platform context (withPlatformContext) every row.

// ----- Tiers ---------------------------------------------------------------------------------

export function listPlans(filter: { onlyPublicActive: boolean }, db: Db = prisma) {
  return db.platformPlan.findMany({
    where: filter.onlyPublicActive ? { status: 'ACTIVE', isPublic: true } : {},
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
  });
}

export function findPlan(planId: string, db: Db = prisma) {
  return db.platformPlan.findUnique({ where: { id: planId } });
}

export function findPlanByCodeOrName(code: string, name: string, db: Db = prisma) {
  return db.platformPlan.findFirst({
    where: { OR: [{ code }, { name: { equals: name, mode: 'insensitive' } }] },
  });
}

export function findTrialPlan(db: Db = prisma) {
  return db.platformPlan.findFirst({ where: { isTrialDefault: true, status: 'ACTIVE' } });
}

export function createPlan(data: Prisma.PlatformPlanCreateInput, db: Db = prisma) {
  return db.platformPlan.create({ data });
}

export function updatePlan(planId: string, data: Prisma.PlatformPlanUpdateInput, db: Db = prisma) {
  return db.platformPlan.update({ where: { id: planId }, data });
}

export function clearTrialDefault(db: Db) {
  return db.platformPlan.updateMany({
    where: { isTrialDefault: true },
    data: { isTrialDefault: false },
  });
}

// ----- Trials and access ---------------------------------------------------------------------

export function createPlatformSubscription(
  db: TenantDb,
  data: Prisma.PlatformSubscriptionUncheckedCreateInput,
) {
  return db.platformSubscription.create({ data });
}

export function findPlatformSubscription(db: TenantDb, gymId: string) {
  return db.platformSubscription.findUnique({ where: { gymId }, include: { trialPlan: true } });
}

export function updatePlatformSubscription(
  db: TenantDb,
  gymId: string,
  data: Prisma.PlatformSubscriptionUpdateInput,
) {
  return db.platformSubscription.update({ where: { gymId }, data });
}

/** Paid invoices that end on or after `since`: what decides access from that day on. */
export function paidCoverage(db: TenantDb, gymId: string, since: CalendarDate) {
  return db.platformInvoice.findMany({
    where: { gymId, status: 'PAID', periodEnd: { gte: fromCalendarDate(since) } },
    select: {
      id: true,
      planId: true,
      billingCycle: true,
      periodStart: true,
      periodEnd: true,
      paidAt: true,
      plan: true,
    },
    orderBy: { periodEnd: 'asc' },
  });
}

/** The most recently ended paid invoice before `before` (for a long-lapsed gym's last tier). */
export function lastPaidBefore(db: TenantDb, gymId: string, before: CalendarDate) {
  return db.platformInvoice.findFirst({
    where: { gymId, status: 'PAID', periodEnd: { lt: fromCalendarDate(before) } },
    select: {
      id: true,
      planId: true,
      billingCycle: true,
      periodStart: true,
      periodEnd: true,
      paidAt: true,
      plan: true,
    },
    orderBy: [{ periodEnd: 'desc' }, { paidAt: 'desc' }],
  });
}

// ----- Usage (tenant tables; the caller's gym context) -----------------------------------------

export function countActiveBranches(db: TenantDb, gymId: string) {
  return db.gymBranch.count({ where: { gymId, isActive: true } });
}

export function countActiveStaff(db: TenantDb, gymId: string) {
  return db.gymStaff.count({ where: { gymId, status: 'ACTIVE' } });
}

/** Members with a current or upcoming, non-cancelled subscription on `today`. */
export async function countActiveMembers(
  db: TenantDb,
  gymId: string,
  today: CalendarDate,
): Promise<number> {
  const rows = await db.$queryRaw<{ count: number }[]>`
    SELECT count(DISTINCT member_id)::int AS count
    FROM member_subscriptions
    WHERE gym_id = ${gymId}::uuid AND cancelled_at IS NULL AND end_date >= ${today}::date`;
  return rows[0]?.count ?? 0;
}

/** Whether the member already counts as active (selling them another plan adds nobody). */
export async function isActiveMember(
  db: TenantDb,
  gymId: string,
  memberId: string,
  today: CalendarDate,
): Promise<boolean> {
  const found = await db.memberSubscription.findFirst({
    where: { gymId, memberId, cancelledAt: null, endDate: { gte: fromCalendarDate(today) } },
    select: { id: true },
  });
  return found !== null;
}

/**
 * Serializes changes that count against one limit of one gym until the transaction ends, so two
 * concurrent requests cannot both take the last free slot.
 */
export async function lockLimit(db: TenantDb, gymId: string, limit: LimitName): Promise<void> {
  const key = `platform-limit:${limit}:${gymId}`;
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
}

// ----- Invoices ------------------------------------------------------------------------------

export const invoiceInclude = {
  gym: { select: { id: true, name: true } },
  issuedBy: { select: { id: true, fullName: true } },
  paymentRecordedBy: { select: { id: true, fullName: true } },
  voidedBy: { select: { id: true, fullName: true } },
} as const satisfies Prisma.PlatformInvoiceInclude;

export type InvoiceRow = Prisma.PlatformInvoiceGetPayload<{ include: typeof invoiceInclude }>;

export async function listInvoices(
  db: TenantDb,
  filter: {
    gymId?: string | undefined;
    status?: PlatformInvoiceStatus | undefined;
    dueBefore?: CalendarDate | undefined;
    skip: number;
    take: number;
  },
): Promise<{ items: InvoiceRow[]; total: number }> {
  const where: Prisma.PlatformInvoiceWhereInput = {
    ...(filter.gymId ? { gymId: filter.gymId } : {}),
    ...(filter.status ? { status: filter.status } : {}),
    ...(filter.dueBefore ? { dueOn: { lt: fromCalendarDate(filter.dueBefore) } } : {}),
  };
  // One after the other: a transaction's connection runs one query at a time.
  const items = await db.platformInvoice.findMany({
    where,
    include: invoiceInclude,
    orderBy: [{ issuedOn: 'desc' }, { invoiceNumber: 'desc' }],
    skip: filter.skip,
    take: filter.take,
  });
  const total = await db.platformInvoice.count({ where });
  return { items, total };
}

/** One invoice; with a gymId, only that gym's. */
export function findInvoice(db: TenantDb, invoiceId: string, gymId?: string) {
  return db.platformInvoice.findFirst({
    where: { id: invoiceId, ...(gymId ? { gymId } : {}) },
    include: invoiceInclude,
  });
}

export function findOpenInvoice(db: TenantDb, gymId: string) {
  return db.platformInvoice.findFirst({
    where: { gymId, status: 'OPEN' },
    select: { id: true },
  });
}

/** Locks one invoice row until the transaction ends (payment and void race each other). */
export async function lockInvoice(db: TenantDb, invoiceId: string): Promise<void> {
  await db.$queryRaw`SELECT id FROM platform_invoices WHERE id = ${invoiceId}::uuid FOR UPDATE`;
}

/** Serializes billing changes of one gym (issuing invoices, answering requests). */
export async function lockGymBilling(db: TenantDb, gymId: string): Promise<void> {
  const key = `platform-billing:${gymId}`;
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
}

/**
 * The next platform invoice number of a financial year. The upsert locks the counter row until
 * the transaction ends, so numbers are gapless (a rolled-back invoice frees its number).
 */
export async function nextInvoiceNumber(db: TenantDb, financialYear: string): Promise<number> {
  const rows = await db.$queryRaw<{ last_number: number }[]>`
    INSERT INTO platform_invoice_sequences (financial_year, last_number, updated_at)
    VALUES (${financialYear}, 1, now())
    ON CONFLICT (financial_year)
    DO UPDATE SET last_number = platform_invoice_sequences.last_number + 1, updated_at = now()
    RETURNING last_number`;
  const number = rows[0]?.last_number;
  if (number === undefined) throw new Error('invoice sequence did not return a number');
  return number;
}

export function createInvoice(db: TenantDb, data: Prisma.PlatformInvoiceUncheckedCreateInput) {
  return db.platformInvoice.create({ data, include: invoiceInclude });
}

export function updateInvoice(
  db: TenantDb,
  invoiceId: string,
  data: Prisma.PlatformInvoiceUncheckedUpdateInput,
) {
  return db.platformInvoice.update({ where: { id: invoiceId }, data, include: invoiceInclude });
}

// ----- Tier change requests ------------------------------------------------------------------

export const requestInclude = {
  gym: { select: { id: true, name: true } },
  plan: { select: { id: true, code: true, name: true } },
  requestedBy: { select: { id: true, fullName: true } },
  handledBy: { select: { id: true, fullName: true } },
} as const satisfies Prisma.PlatformPlanRequestInclude;

export type RequestRow = Prisma.PlatformPlanRequestGetPayload<{ include: typeof requestInclude }>;

export async function listRequests(
  db: TenantDb,
  filter: {
    gymId?: string | undefined;
    status?: PlatformPlanRequestStatus | undefined;
    skip: number;
    take: number;
  },
): Promise<{ items: RequestRow[]; total: number }> {
  const where: Prisma.PlatformPlanRequestWhereInput = {
    ...(filter.gymId ? { gymId: filter.gymId } : {}),
    ...(filter.status ? { status: filter.status } : {}),
  };
  // One after the other: a transaction's connection runs one query at a time.
  const items = await db.platformPlanRequest.findMany({
    where,
    include: requestInclude,
    orderBy: { createdAt: 'desc' },
    skip: filter.skip,
    take: filter.take,
  });
  const total = await db.platformPlanRequest.count({ where });
  return { items, total };
}

export function findRequest(db: TenantDb, requestId: string, gymId?: string) {
  return db.platformPlanRequest.findFirst({
    where: { id: requestId, ...(gymId ? { gymId } : {}) },
    include: requestInclude,
  });
}

export function findOpenRequest(db: TenantDb, gymId: string) {
  return db.platformPlanRequest.findFirst({
    where: { gymId, status: 'OPEN' },
    include: requestInclude,
  });
}

export function createRequest(db: TenantDb, data: Prisma.PlatformPlanRequestUncheckedCreateInput) {
  return db.platformPlanRequest.create({ data, include: requestInclude });
}

/** Closes an OPEN request. False when it was no longer open. */
export async function closeRequest(
  db: TenantDb,
  requestId: string,
  data: {
    status: Exclude<PlatformPlanRequestStatus, 'OPEN'>;
    handledById: string | null;
    declineReason?: string | null;
    invoiceId?: string | null;
  },
): Promise<boolean> {
  const { count } = await db.platformPlanRequest.updateMany({
    where: { id: requestId, status: 'OPEN' },
    data: { ...data, handledAt: new Date() },
  });
  return count === 1;
}

// ----- Owners (notification recipients) ------------------------------------------------------

export function listOwnerUserIds(db: TenantDb, gymId: string) {
  return db.gymStaff.findMany({
    where: { gymId, status: 'ACTIVE', role: 'OWNER' },
    select: { userId: true },
  });
}
