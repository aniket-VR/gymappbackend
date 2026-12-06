import { dateString } from '../../utils/dates.js';
import { paginationMetaSchema } from '../../utils/pagination.js';
import { z } from '../../utils/zod.js';
import { paymentMethodSchema } from '../payments/payments.validation.js';
import { expenseKindSchema } from './expense-categories.types.js';
import type { ExpenseWithDetails } from './expenses.repository.js';

export const expenseSchema = z
  .object({
    id: z.uuid(),
    kind: expenseKindSchema,
    branchId: z.uuid(),
    branchName: z.string(),
    categoryId: z.uuid(),
    categoryName: z.string(),
    staff: z
      .object({ staffId: z.uuid(), fullName: z.string() })
      .nullable()
      .openapi({ description: 'Who was paid (salary and commission payouts).' }),
    payPeriod: z
      .string()
      .nullable()
      .openapi({ example: '2026-11', description: 'Month a payout is for (YYYY-MM).' }),
    amountPaise: z.number().int(),
    gstPaise: z.number().int(),
    method: paymentMethodSchema,
    payee: z.string().nullable(),
    description: z.string(),
    reference: z.string().nullable(),
    paidAt: z.iso.datetime(),
    spentOn: z.iso.date().openapi({ description: "In the branch's time zone." }),
    recordedBy: z.object({ userId: z.uuid(), fullName: z.string() }).nullable(),
    voided: z.boolean(),
    voidedAt: z.iso.datetime().nullable(),
    voidReason: z.string().nullable(),
    createdAt: z.iso.datetime(),
  })
  .openapi('Expense');

export type ExpenseData = z.infer<typeof expenseSchema>;

export function toExpenseData(row: ExpenseWithDetails): ExpenseData {
  return {
    id: row.id,
    kind: row.kind,
    branchId: row.branchId,
    branchName: row.branch.name,
    categoryId: row.categoryId,
    categoryName: row.category.name,
    staff:
      row.staffId && row.staff ? { staffId: row.staffId, fullName: row.staff.user.fullName } : null,
    payPeriod: row.payPeriod ? dateString(row.payPeriod).slice(0, 7) : null,
    amountPaise: row.amountPaise,
    gstPaise: row.gstPaise,
    method: row.method,
    payee: row.payee,
    description: row.description,
    reference: row.reference,
    paidAt: row.paidAt.toISOString(),
    spentOn: dateString(row.spentOn),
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

export const expenseResponseSchema = z.object({ data: expenseSchema }).openapi('ExpenseResponse');
export const expenseListResponseSchema = z
  .object({
    data: z.array(expenseSchema),
    meta: paginationMetaSchema.extend({
      summary: z.object({
        totalPaise: z
          .number()
          .int()
          .openapi({ description: 'Live expenses matching the filters.' }),
        gstPaise: z.number().int(),
      }),
    }),
  })
  .openapi('ExpenseListResponse');
