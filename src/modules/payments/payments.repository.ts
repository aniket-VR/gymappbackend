import type { TenantDb } from '../../config/tenancy.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { PaymentKind } from '../../generated/prisma/client.js';

// Tenant tables: require a TenantDb, and still filter by gymId explicitly.

const saleMoney = {
  totalPaise: true,
  amountPaidPaise: true,
  gstRateBps: true,
  cancelledAt: true,
} as const;

export const paymentInclude = {
  member: { select: { fullName: true, memberNumber: true, phone: true, homeBranchId: true } },
  branch: {
    select: {
      name: true,
      addressLine1: true,
      addressLine2: true,
      city: true,
      state: true,
      postalCode: true,
      phone: true,
    },
  },
  subscription: { select: { planName: true, startDate: true, endDate: true, ...saleMoney } },
  ptCredit: {
    select: {
      name: true,
      startDate: true,
      endDate: true,
      ...saleMoney,
      subscription: { select: { cancelledAt: true } },
    },
  },
  recordedBy: { select: { fullName: true } },
} satisfies Prisma.PaymentInclude;

export type PaymentWithDetails = Prisma.PaymentGetPayload<{ include: typeof paymentInclude }>;

export function findPayment(db: TenantDb, gymId: string, paymentId: string) {
  return db.payment.findUnique({
    where: { gymId_id: { gymId, id: paymentId } },
    include: paymentInclude,
  });
}

export type PaymentWhere = Prisma.PaymentWhereInput & { gymId: string };

export async function listPayments(
  db: TenantDb,
  where: PaymentWhere,
  page: { skip: number; take: number },
): Promise<{ items: PaymentWithDetails[]; total: number }> {
  // One after another: they share the transaction's connection.
  const items = await db.payment.findMany({
    where,
    include: paymentInclude,
    orderBy: [{ paidAt: 'desc' }, { id: 'desc' }],
    ...page,
  });
  const total = await db.payment.count({ where });
  return { items, total };
}

/** Live (not voided) totals by kind for the same filters. */
export async function sumLiveByKind(
  db: TenantDb,
  where: PaymentWhere,
): Promise<Record<PaymentKind, number>> {
  const groups = await db.payment.groupBy({
    by: ['kind'],
    where: { ...where, voidedAt: null },
    _sum: { amountPaise: true },
  });
  const sums: Record<PaymentKind, number> = { PAYMENT: 0, REFUND: 0 };
  for (const g of groups) sums[g.kind] = g._sum.amountPaise ?? 0;
  return sums;
}

export function findSubscriptionSale(db: TenantDb, gymId: string, subscriptionId: string) {
  return db.memberSubscription.findUnique({
    where: { gymId_id: { gymId, id: subscriptionId } },
    select: {
      id: true,
      memberId: true,
      branchId: true,
      planName: true,
      ...saleMoney,
      member: { select: { homeBranchId: true } },
    },
  });
}

export function findPtCreditSale(db: TenantDb, gymId: string, ptCreditId: string) {
  return db.ptCredit.findUnique({
    where: { gymId_id: { gymId, id: ptCreditId } },
    select: {
      id: true,
      memberId: true,
      branchId: true,
      name: true,
      ...saleMoney,
      subscription: { select: { cancelledAt: true } },
      member: { select: { homeBranchId: true } },
    },
  });
}

export type SaleTable = 'SUBSCRIPTION' | 'PT_CREDIT';

/**
 * Atomically adds `delta` (negative to subtract) to a sale's amount paid, only if the result
 * stays within 0..total and, with `requireOpen`, the sale is not cancelled. False otherwise, so
 * concurrent payments can never overpay a sale or refund more than was paid. (The database
 * CHECK constraints enforce the same range.)
 */
export async function adjustAmountPaid(
  db: TenantDb,
  sale: { table: SaleTable; gymId: string; id: string },
  delta: number,
  requireOpen: boolean,
): Promise<boolean> {
  const open = requireOpen ? Prisma.sql`AND cancelled_at IS NULL` : Prisma.empty;
  const updated =
    sale.table === 'SUBSCRIPTION'
      ? await db.$executeRaw`
          UPDATE member_subscriptions
             SET amount_paid_paise = amount_paid_paise + ${delta}, updated_at = now()
           WHERE gym_id = ${sale.gymId}::uuid AND id = ${sale.id}::uuid
             AND amount_paid_paise + ${delta} BETWEEN 0 AND total_paise ${open}`
      : await db.$executeRaw`
          UPDATE pt_credits
             SET amount_paid_paise = amount_paid_paise + ${delta}, updated_at = now()
           WHERE gym_id = ${sale.gymId}::uuid AND id = ${sale.id}::uuid
             AND amount_paid_paise + ${delta} BETWEEN 0 AND total_paise ${open}`;
  return updated === 1;
}

/**
 * The next receipt number of a series. The upsert locks the counter row until the transaction
 * ends, so numbers are issued in order without gaps (a rolled-back payment frees its number).
 */
export async function nextReceiptNumber(
  db: TenantDb,
  gymId: string,
  kind: PaymentKind,
  financialYear: string,
): Promise<number> {
  const rows = await db.$queryRaw<{ last_number: number }[]>`
    INSERT INTO receipt_sequences (gym_id, kind, financial_year, last_number, updated_at)
    VALUES (${gymId}::uuid, ${kind}::payment_kind, ${financialYear}, 1, now())
    ON CONFLICT (gym_id, kind, financial_year)
    DO UPDATE SET last_number = receipt_sequences.last_number + 1, updated_at = now()
    RETURNING last_number`;
  const number = rows[0]?.last_number;
  if (number === undefined) throw new Error('receipt sequence did not return a number');
  return number;
}

export function createPayment(db: TenantDb, data: Prisma.PaymentUncheckedCreateInput) {
  return db.payment.create({ data, include: paymentInclude });
}

/** Marks a live payment voided. False when it was already voided. */
export async function markVoided(
  db: TenantDb,
  gymId: string,
  paymentId: string,
  data: { voidedById: string; voidReason: string },
): Promise<boolean> {
  const { count } = await db.payment.updateMany({
    where: { gymId, id: paymentId, voidedAt: null },
    data: { ...data, voidedAt: new Date() },
  });
  return count === 1;
}

export interface DueRow {
  sale_type: SaleTable;
  sale_id: string;
  member_id: string;
  full_name: string;
  member_number: number;
  phone: string;
  branch_id: string;
  name: string;
  total_paise: number;
  amount_paid_paise: number;
  start_date: Date | null;
  end_date: Date | null;
  created_at: Date;
}

/**
 * Sales with money still due (not cancelled, paid < total), oldest sale first, with the total
 * due across all pages. Branch-restricted callers see sales made at their branches.
 */
export async function listDues(
  db: TenantDb,
  gymId: string,
  filter: { branchIds: string[] | null; memberId?: string | undefined },
  page: { skip: number; take: number },
): Promise<{ items: DueRow[]; total: number; totalDuePaise: number }> {
  const conditions = [
    filter.branchIds ? Prisma.sql`d.branch_id = ANY(${filter.branchIds}::uuid[])` : null,
    filter.memberId ? Prisma.sql`d.member_id = ${filter.memberId}::uuid` : null,
  ].filter((c): c is Prisma.Sql => c !== null);
  const where = conditions.length
    ? Prisma.sql`WHERE ${Prisma.join(conditions, ' AND ')}`
    : Prisma.empty;
  const dues = Prisma.sql`
    SELECT 'SUBSCRIPTION' AS sale_type, s.id AS sale_id, s.member_id, s.branch_id,
           s.plan_name AS name, s.total_paise, s.amount_paid_paise, s.start_date, s.end_date,
           s.created_at
      FROM member_subscriptions s
     WHERE s.gym_id = ${gymId}::uuid AND s.cancelled_at IS NULL
       AND s.amount_paid_paise < s.total_paise
    UNION ALL
    SELECT 'PT_CREDIT', c.id, c.member_id, c.branch_id, c.name, c.total_paise,
           c.amount_paid_paise, c.start_date, c.end_date, c.created_at
      FROM pt_credits c
     WHERE c.gym_id = ${gymId}::uuid AND c.cancelled_at IS NULL
       AND c.amount_paid_paise < c.total_paise`;

  const items = await db.$queryRaw<DueRow[]>`
    SELECT d.*, m.full_name, m.member_number, m.phone
      FROM (${dues}) d
      JOIN members m ON m.gym_id = ${gymId}::uuid AND m.id = d.member_id
      ${where}
     ORDER BY d.created_at, d.sale_id
     LIMIT ${page.take} OFFSET ${page.skip}`;
  const totals = await db.$queryRaw<{ total: bigint; due: bigint | null }[]>`
    SELECT count(*) AS total, sum(d.total_paise - d.amount_paid_paise) AS due
      FROM (${dues}) d
      ${where}`;
  return {
    items,
    total: Number(totals[0]?.total ?? 0),
    totalDuePaise: Number(totals[0]?.due ?? 0),
  };
}
