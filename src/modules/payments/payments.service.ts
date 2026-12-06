import { type TenantDb, withTenant } from '../../config/tenancy.js';
import { canAccessBranch, type TenantContext } from '../../middlewares/requireGymPermission.js';
import { fromCalendarDate, todayIn } from '../../utils/dates.js';
import { AppError, ConflictError, NotFoundError } from '../../utils/errors.js';
import { resolvePaidAt } from '../../utils/paid-at.js';
import { type PaginationMeta, toSkipTake } from '../../utils/pagination.js';
import { findGymById } from '../gyms/gyms.repository.js';
import { Outbox } from '../notifications/notifications.outbox.js';
import * as templates from '../notifications/notifications.templates.js';
import {
  assertBranchInScope,
  isMemberVisible,
  loadOpenBranch,
} from '../members/members.service.js';
import * as repository from './payments.repository.js';
import type { SaleTable } from './payments.repository.js';
import {
  amountDue,
  financialYear,
  formatReceiptNo,
  PAYMENT_BACKDATE_DAYS,
} from './payments.rules.js';
import {
  type DueData,
  type PaymentData,
  type ReceiptData,
  toDueData,
  toPaymentData,
  toReceiptData,
} from './payments.types.js';
import type {
  CollectPaymentBody,
  ListDuesQuery,
  ListPaymentsQuery,
  RefundBody,
  VoidPaymentBody,
} from './payments.validation.js';

const paymentNotFound = () => new NotFoundError('Payment not found', 'PAYMENT_NOT_FOUND');

interface Sale {
  table: SaleTable;
  gymId: string;
  id: string;
  memberId: string;
  branchId: string;
  totalPaise: number;
  amountPaidPaise: number;
  cancelled: boolean;
}

/** The sale a payment is for, if the caller can see its member (404 otherwise). */
async function loadSale(
  db: TenantDb,
  tenant: TenantContext,
  target: { subscriptionId?: string | undefined; ptCreditId?: string | undefined },
): Promise<Sale> {
  if (target.subscriptionId) {
    const sub = await repository.findSubscriptionSale(db, tenant.gymId, target.subscriptionId);
    if (!sub || !isMemberVisible(tenant, sub.member.homeBranchId)) {
      throw new NotFoundError('Subscription not found', 'SUBSCRIPTION_NOT_FOUND');
    }
    return {
      table: 'SUBSCRIPTION',
      gymId: tenant.gymId,
      id: sub.id,
      memberId: sub.memberId,
      branchId: sub.branchId,
      totalPaise: sub.totalPaise,
      amountPaidPaise: sub.amountPaidPaise,
      cancelled: sub.cancelledAt !== null,
    };
  }
  const credit = target.ptCreditId
    ? await repository.findPtCreditSale(db, tenant.gymId, target.ptCreditId)
    : null;
  if (!credit || !isMemberVisible(tenant, credit.member.homeBranchId)) {
    throw new NotFoundError('PT credit not found', 'PT_CREDIT_NOT_FOUND');
  }
  return {
    table: 'PT_CREDIT',
    gymId: tenant.gymId,
    id: credit.id,
    memberId: credit.memberId,
    branchId: credit.branchId,
    totalPaise: credit.totalPaise,
    amountPaidPaise: credit.amountPaidPaise,
    cancelled: credit.cancelledAt !== null || credit.subscription?.cancelledAt != null,
  };
}

/** Where the money changed hands: the given branch, else the sale's (or the caller's own). */
async function paymentBranch(
  db: TenantDb,
  tenant: TenantContext,
  sale: Sale,
  branchId: string | undefined,
) {
  const chosen =
    branchId ??
    (canAccessBranch(tenant, sale.branchId)
      ? sale.branchId
      : (tenant.branchIds?.[0] ?? sale.branchId));
  assertBranchInScope(tenant, chosen);
  return loadOpenBranch(db, tenant.gymId, chosen);
}

/** Records the payment or refund row with the next receipt number of its series. */
async function issue(
  db: TenantDb,
  outbox: Outbox,
  tenant: TenantContext,
  sale: Sale,
  branch: { id: string; timezone: string },
  entry: {
    kind: 'PAYMENT' | 'REFUND';
    amountPaise: number;
    method: CollectPaymentBody['method'];
    reference: string | undefined;
    note: string | undefined;
    paidAt: Date;
  },
): Promise<PaymentData> {
  const gym = await findGymById(tenant.gymId);
  if (!gym) throw new NotFoundError('Gym not found', 'GYM_NOT_FOUND');
  const paidOn = todayIn(branch.timezone, entry.paidAt);
  const year = financialYear(paidOn);
  const number = await repository.nextReceiptNumber(db, tenant.gymId, entry.kind, year);
  const created = await repository.createPayment(db, {
    gymId: tenant.gymId,
    memberId: sale.memberId,
    branchId: branch.id,
    kind: entry.kind,
    subscriptionId: sale.table === 'SUBSCRIPTION' ? sale.id : null,
    ptCreditId: sale.table === 'PT_CREDIT' ? sale.id : null,
    amountPaise: entry.amountPaise,
    method: entry.method,
    reference: entry.reference ?? null,
    note: entry.note ?? null,
    paidAt: entry.paidAt,
    paidOn: fromCalendarDate(paidOn),
    financialYear: year,
    receiptNumber: number,
    receiptNo: formatReceiptNo(gym.receiptPrefix, entry.kind, year, number),
    issuerName: gym.legalName ?? gym.name,
    issuerGstin: gym.gstin,
    recordedById: tenant.userId,
  });
  const data = toPaymentData(created);
  // The member's receipt (app inbox, email, push), sent once this transaction commits.
  await outbox.notifyMember(db, {
    gymId: tenant.gymId,
    memberId: sale.memberId,
    content: templates.receipt({
      gymId: tenant.gymId,
      gymName: gym.name,
      kind: entry.kind,
      paymentId: data.id,
      receiptNo: data.receiptNo,
      amountPaise: data.amountPaise,
      method: data.method,
      saleName: data.sale.name,
      amountDuePaise: data.sale.amountDuePaise,
    }),
  });
  return data;
}

const exceedsDue = (due: number) =>
  new AppError(409, 'AMOUNT_EXCEEDS_DUE', `Only ${due} paise is due on this sale`, [
    { amountDuePaise: due },
  ]);

/** Records money received for a sale (an installment or the full balance). */
export async function collectPayment(
  tenant: TenantContext,
  input: CollectPaymentBody,
): Promise<PaymentData> {
  const paidAt = resolvePaidAt(input.paidAt, PAYMENT_BACKDATE_DAYS);
  const outbox = new Outbox();
  const payment = await withTenant(tenant, async (db) => {
    const sale = await loadSale(db, tenant, input);
    if (sale.cancelled) {
      throw new ConflictError('This sale was cancelled; nothing is due', 'SALE_CANCELLED');
    }
    const due = amountDue(sale);
    if (input.amountPaise > due) throw exceedsDue(due);
    const branch = await paymentBranch(db, tenant, sale, input.branchId);
    // Atomic: a concurrent payment may have reduced the balance since it was read.
    if (!(await repository.adjustAmountPaid(db, sale, input.amountPaise, true))) {
      const fresh = await loadSale(db, tenant, input);
      throw exceedsDue(amountDue(fresh));
    }
    return issue(db, outbox, tenant, sale, branch, {
      kind: 'PAYMENT',
      amountPaise: input.amountPaise,
      method: input.method,
      reference: input.reference,
      note: input.note,
      paidAt,
    });
  });
  outbox.flush();
  return payment;
}

const exceedsPaid = (paid: number) =>
  new AppError(409, 'REFUND_EXCEEDS_PAID', `Only ${paid} paise was paid on this sale`, [
    { amountPaidPaise: paid },
  ]);

/** Records money paid back to the member, up to what they paid for the sale. */
export async function refund(tenant: TenantContext, input: RefundBody): Promise<PaymentData> {
  const paidAt = resolvePaidAt(input.paidAt, PAYMENT_BACKDATE_DAYS);
  const outbox = new Outbox();
  const payment = await withTenant(tenant, async (db) => {
    const sale = await loadSale(db, tenant, input);
    if (input.amountPaise > sale.amountPaidPaise) throw exceedsPaid(sale.amountPaidPaise);
    const branch = await paymentBranch(db, tenant, sale, input.branchId);
    if (!(await repository.adjustAmountPaid(db, sale, -input.amountPaise, false))) {
      const fresh = await loadSale(db, tenant, input);
      throw exceedsPaid(fresh.amountPaidPaise);
    }
    return issue(db, outbox, tenant, sale, branch, {
      kind: 'REFUND',
      amountPaise: input.amountPaise,
      method: input.method,
      reference: input.reference,
      note: input.reason,
      paidAt,
    });
  });
  outbox.flush();
  return payment;
}

/** A payment at one of the caller's branches (404 otherwise). */
async function loadVisiblePayment(db: TenantDb, tenant: TenantContext, paymentId: string) {
  const row = await repository.findPayment(db, tenant.gymId, paymentId);
  if (!row || !canAccessBranch(tenant, row.branchId)) throw paymentNotFound();
  return row;
}

export async function getPayment(tenant: TenantContext, paymentId: string): Promise<PaymentData> {
  return toPaymentData(await withTenant(tenant, (db) => loadVisiblePayment(db, tenant, paymentId)));
}

export async function getReceipt(tenant: TenantContext, paymentId: string): Promise<ReceiptData> {
  return toReceiptData(await withTenant(tenant, (db) => loadVisiblePayment(db, tenant, paymentId)));
}

/**
 * Voids a payment or refund entered by mistake. It keeps its receipt number (shown as VOID) and
 * its amount leaves the sale's balance, which must stay within 0..total.
 */
export async function voidPayment(
  tenant: TenantContext,
  paymentId: string,
  input: VoidPaymentBody,
): Promise<PaymentData> {
  return withTenant(tenant, async (db) => {
    const row = await loadVisiblePayment(db, tenant, paymentId);
    const marked = await repository.markVoided(db, tenant.gymId, paymentId, {
      voidedById: tenant.userId,
      voidReason: input.reason,
    });
    if (!marked)
      throw new ConflictError('This payment is already voided', 'PAYMENT_ALREADY_VOIDED');
    const saleId = row.subscriptionId ?? row.ptCreditId;
    if (!saleId) throw new Error(`payment ${row.id} has no sale`);
    const table: SaleTable = row.subscriptionId ? 'SUBSCRIPTION' : 'PT_CREDIT';
    const sale = { table, gymId: tenant.gymId, id: saleId };
    const delta = row.kind === 'PAYMENT' ? -row.amountPaise : row.amountPaise;
    if (!(await repository.adjustAmountPaid(db, sale, delta, false))) {
      throw new ConflictError(
        row.kind === 'PAYMENT'
          ? 'Refunds on this sale exceed what would remain paid. Void the refund first.'
          : 'Voiding this refund would make the sale overpaid.',
        'VOID_WOULD_UNBALANCE',
      );
    }
    const fresh = await repository.findPayment(db, tenant.gymId, paymentId);
    if (!fresh) throw paymentNotFound();
    return toPaymentData(fresh);
  });
}

/** Payments at the caller's branches, newest first, with live totals for the filters. */
export async function listPayments(
  tenant: TenantContext,
  query: ListPaymentsQuery,
): Promise<{
  data: PaymentData[];
  meta: PaginationMeta & {
    summary: { collectedPaise: number; refundedPaise: number; netPaise: number };
  };
}> {
  if (query.branchId) assertBranchInScope(tenant, query.branchId);
  const where: repository.PaymentWhere = {
    gymId: tenant.gymId,
    ...(query.branchId
      ? { branchId: query.branchId }
      : tenant.branchIds
        ? { branchId: { in: tenant.branchIds } }
        : {}),
    ...(query.memberId ? { memberId: query.memberId } : {}),
    ...(query.subscriptionId ? { subscriptionId: query.subscriptionId } : {}),
    ...(query.ptCreditId ? { ptCreditId: query.ptCreditId } : {}),
    ...(query.kind ? { kind: query.kind } : {}),
    ...(query.method ? { method: query.method } : {}),
    ...(query.from || query.to
      ? {
          paidOn: {
            ...(query.from ? { gte: fromCalendarDate(query.from) } : {}),
            ...(query.to ? { lte: fromCalendarDate(query.to) } : {}),
          },
        }
      : {}),
  };
  const statusFilter =
    query.status === 'LIVE'
      ? { voidedAt: null }
      : query.status === 'VOIDED'
        ? { voidedAt: { not: null } }
        : {};
  const { items, total, sums } = await withTenant(tenant, async (db) => ({
    ...(await repository.listPayments(db, { ...where, ...statusFilter }, toSkipTake(query))),
    sums: await repository.sumLiveByKind(db, where),
  }));
  return {
    data: items.map(toPaymentData),
    meta: {
      page: query.page,
      pageSize: query.pageSize,
      total,
      summary: {
        collectedPaise: sums.PAYMENT,
        refundedPaise: sums.REFUND,
        netPaise: sums.PAYMENT - sums.REFUND,
      },
    },
  };
}

/** Sales with money still due, oldest first. */
export async function listDues(
  tenant: TenantContext,
  query: ListDuesQuery,
): Promise<{ data: DueData[]; meta: PaginationMeta & { totalDuePaise: number } }> {
  if (query.branchId) assertBranchInScope(tenant, query.branchId);
  const branchIds = query.branchId ? [query.branchId] : tenant.branchIds;
  const { items, total, totalDuePaise } = await withTenant(tenant, (db) =>
    repository.listDues(
      db,
      tenant.gymId,
      { branchIds, memberId: query.memberId },
      toSkipTake(query),
    ),
  );
  return {
    data: items.map(toDueData),
    meta: { page: query.page, pageSize: query.pageSize, total, totalDuePaise },
  };
}
