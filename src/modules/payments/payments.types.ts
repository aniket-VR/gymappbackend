import { dateString } from '../../utils/dates.js';
import { splitInclusiveGst } from '../../utils/money.js';
import { paginationMetaSchema } from '../../utils/pagination.js';
import { z } from '../../utils/zod.js';
import type { DueRow, PaymentWithDetails } from './payments.repository.js';
import { paymentKindSchema, paymentMethodSchema } from './payments.validation.js';
import { saleBalance, saleBalanceFields } from './sale-balance.js';

const saleTypeSchema = z.enum(['SUBSCRIPTION', 'PT_CREDIT']).openapi('SaleType');

const saleSummarySchema = z
  .object({
    type: saleTypeSchema,
    id: z.uuid(),
    name: z.string().openapi({ description: 'Plan or PT package name.' }),
    startDate: z.iso.date().nullable(),
    endDate: z.iso.date().nullable(),
    totalPaise: z.number().int(),
    ...saleBalanceFields,
  })
  .openapi('SaleSummary', { description: 'The sale as it stands now.' });

type SaleSummary = z.infer<typeof saleSummarySchema>;

/** The sale a payment belongs to (exactly one of subscription / PT credit is loaded). */
function saleOf(row: PaymentWithDetails): { summary: SaleSummary; gstRateBps: number } {
  const sub = row.subscriptionId ? row.subscription : null;
  const credit = row.ptCreditId ? row.ptCredit : null;
  const sale = sub ?? credit;
  if (!sale) throw new Error(`payment ${row.id} has no sale`);
  const cancelled = sub
    ? sub.cancelledAt !== null
    : credit !== null && (credit.cancelledAt !== null || credit.subscription?.cancelledAt != null);
  return {
    gstRateBps: sale.gstRateBps,
    summary: {
      type: sub ? 'SUBSCRIPTION' : 'PT_CREDIT',
      id: row.subscriptionId ?? row.ptCreditId ?? '',
      name: sub ? sub.planName : (credit?.name ?? ''),
      startDate: sale.startDate ? dateString(sale.startDate) : null,
      endDate: sale.endDate ? dateString(sale.endDate) : null,
      totalPaise: sale.totalPaise,
      ...saleBalance({
        totalPaise: sale.totalPaise,
        amountPaidPaise: sale.amountPaidPaise,
        cancelled,
      }),
    },
  };
}

export const paymentSchema = z
  .object({
    id: z.uuid(),
    kind: paymentKindSchema,
    receiptNo: z.string().openapi({ example: 'IT/2026-27/000123' }),
    memberId: z.uuid(),
    member: z.object({ fullName: z.string(), memberNumber: z.number().int() }),
    branchId: z.uuid(),
    branchName: z.string(),
    sale: saleSummarySchema,
    amountPaise: z.number().int(),
    method: paymentMethodSchema,
    reference: z.string().nullable(),
    note: z.string().nullable().openapi({ description: 'Staff-only; the reason for a refund.' }),
    paidAt: z.iso.datetime(),
    paidOn: z.iso.date().openapi({ description: "In the branch's time zone." }),
    financialYear: z.string().openapi({ example: '2026-27' }),
    recordedBy: z.object({ userId: z.uuid(), fullName: z.string() }).nullable(),
    voided: z.boolean(),
    voidedAt: z.iso.datetime().nullable(),
    voidReason: z.string().nullable(),
    createdAt: z.iso.datetime(),
  })
  .openapi('Payment');

export type PaymentData = z.infer<typeof paymentSchema>;

export function toPaymentData(row: PaymentWithDetails): PaymentData {
  const sale = saleOf(row).summary;
  return {
    id: row.id,
    kind: row.kind,
    receiptNo: row.receiptNo,
    memberId: row.memberId,
    member: { fullName: row.member.fullName, memberNumber: row.member.memberNumber },
    branchId: row.branchId,
    branchName: row.branch.name,
    sale,
    amountPaise: row.amountPaise,
    method: row.method,
    reference: row.reference,
    note: row.note,
    paidAt: row.paidAt.toISOString(),
    paidOn: dateString(row.paidOn),
    financialYear: row.financialYear,
    recordedBy:
      row.recordedById && row.recordedBy
        ? { userId: row.recordedById, fullName: row.recordedBy.fullName }
        : null,
    voided: row.voidedAt !== null,
    voidedAt: row.voidedAt?.toISOString() ?? null,
    voidReason: row.voidReason,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Printable receipt (payment) or refund voucher, for the dashboard and the member app. */
export const receiptSchema = z
  .object({
    paymentId: z.uuid(),
    title: z.enum(['Payment receipt', 'Refund voucher']),
    receiptNo: z.string(),
    kind: paymentKindSchema,
    issuedOn: z.iso.date(),
    paidAt: z.iso.datetime(),
    issuer: z.object({
      name: z.string(),
      gstin: z.string().nullable(),
      branch: z.object({
        name: z.string(),
        address: z.array(z.string()).openapi({ description: 'Address lines, ready to print.' }),
        phone: z.string().nullable(),
      }),
    }),
    member: z.object({
      fullName: z.string(),
      memberNumber: z.number().int(),
      phone: z.string(),
    }),
    item: z.object({
      type: saleTypeSchema,
      name: z.string(),
      startDate: z.iso.date().nullable(),
      endDate: z.iso.date().nullable(),
      totalPaise: z.number().int().openapi({ description: 'Sale total, GST included.' }),
    }),
    amountPaise: z.number().int(),
    gstRateBps: z.number().int(),
    taxBreakdown: z
      .object({ basePaise: z.number().int(), gstPaise: z.number().int() })
      .openapi({ description: 'Taxable value and GST contained in amountPaise.' }),
    method: paymentMethodSchema,
    reference: z.string().nullable(),
    balance: z
      .object({ amountPaidPaise: z.number().int(), amountDuePaise: z.number().int() })
      .openapi({ description: 'The sale as it stands now (not when this receipt was issued).' }),
    voided: z.boolean().openapi({ description: 'A voided receipt must be shown as VOID.' }),
  })
  .openapi('Receipt');

export type ReceiptData = z.infer<typeof receiptSchema>;

export function toReceiptData(row: PaymentWithDetails): ReceiptData {
  const { summary: sale, gstRateBps } = saleOf(row);
  const b = row.branch;
  return {
    paymentId: row.id,
    title: row.kind === 'REFUND' ? 'Refund voucher' : 'Payment receipt',
    receiptNo: row.receiptNo,
    kind: row.kind,
    issuedOn: dateString(row.paidOn),
    paidAt: row.paidAt.toISOString(),
    issuer: {
      name: row.issuerName,
      gstin: row.issuerGstin,
      branch: {
        name: b.name,
        address: [b.addressLine1, b.addressLine2, `${b.city}, ${b.state} ${b.postalCode}`].filter(
          (line): line is string => Boolean(line),
        ),
        phone: b.phone,
      },
    },
    member: {
      fullName: row.member.fullName,
      memberNumber: row.member.memberNumber,
      phone: row.member.phone,
    },
    item: {
      type: sale.type,
      name: sale.name,
      startDate: sale.startDate,
      endDate: sale.endDate,
      totalPaise: sale.totalPaise,
    },
    amountPaise: row.amountPaise,
    gstRateBps,
    taxBreakdown: splitInclusiveGst(row.amountPaise, gstRateBps),
    method: row.method,
    reference: row.reference,
    balance: { amountPaidPaise: sale.amountPaidPaise, amountDuePaise: sale.amountDuePaise },
    voided: row.voidedAt !== null,
  };
}

export const dueSchema = z
  .object({
    sale: saleSummarySchema.omit({ paymentStatus: true }),
    member: z.object({
      id: z.uuid(),
      fullName: z.string(),
      memberNumber: z.number().int(),
      phone: z.string(),
    }),
    branchId: z.uuid().openapi({ description: 'Where the sale was made.' }),
    soldAt: z.iso.datetime(),
  })
  .openapi('Due');

export type DueData = z.infer<typeof dueSchema>;

export function toDueData(row: DueRow): DueData {
  return {
    sale: {
      type: row.sale_type,
      id: row.sale_id,
      name: row.name,
      startDate: row.start_date ? dateString(row.start_date) : null,
      endDate: row.end_date ? dateString(row.end_date) : null,
      totalPaise: row.total_paise,
      amountPaidPaise: row.amount_paid_paise,
      amountDuePaise: row.total_paise - row.amount_paid_paise,
    },
    member: {
      id: row.member_id,
      fullName: row.full_name,
      memberNumber: row.member_number,
      phone: row.phone,
    },
    branchId: row.branch_id,
    soldAt: row.created_at.toISOString(),
  };
}

/** The member app's list entry: no staff notes or staff identities. */
export const myPaymentSchema = z
  .object({
    id: z.uuid(),
    memberId: z.uuid(),
    gymName: z.string(),
    kind: paymentKindSchema,
    receiptNo: z.string(),
    itemName: z.string(),
    amountPaise: z.number().int(),
    method: paymentMethodSchema,
    paidOn: z.iso.date(),
  })
  .openapi('MyPayment');

export type MyPaymentData = z.infer<typeof myPaymentSchema>;

export const paymentResponseSchema = z.object({ data: paymentSchema }).openapi('PaymentResponse');
export const paymentListResponseSchema = z
  .object({
    data: z.array(paymentSchema),
    meta: paginationMetaSchema.extend({
      summary: z
        .object({
          collectedPaise: z.number().int(),
          refundedPaise: z.number().int(),
          netPaise: z.number().int(),
        })
        .openapi({ description: 'Live payments matching the filters (all pages).' }),
    }),
  })
  .openapi('PaymentListResponse');
export const receiptResponseSchema = z.object({ data: receiptSchema }).openapi('ReceiptResponse');
export const duesListResponseSchema = z
  .object({
    data: z.array(dueSchema),
    meta: paginationMetaSchema.extend({
      totalDuePaise: z.number().int().openapi({ description: 'Across all pages.' }),
    }),
  })
  .openapi('DuesListResponse');
export const myPaymentListResponseSchema = z
  .object({ data: z.array(myPaymentSchema), meta: paginationMetaSchema })
  .openapi('MyPaymentListResponse');
