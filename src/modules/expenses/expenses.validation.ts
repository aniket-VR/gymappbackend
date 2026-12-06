import { daysBetween } from '../../utils/dates.js';
import { paginationQuery } from '../../utils/pagination.js';
import { z } from '../../utils/zod.js';
import { paymentMethodSchema } from '../payments/payments.validation.js';
import { expenseKindSchema } from './expense-categories.types.js';
import { EXPENSE_BACKDATE_DAYS } from './expenses.rules.js';

/** Longest date range one expense list query may cover. */
export const MAX_EXPENSE_RANGE_DAYS = 366;
export const MAX_EXPENSE_PAISE = 100_000_000;

const calendarDate = z.iso.date().openapi({ example: '2026-04-01', description: 'YYYY-MM-DD' });

/** Fields shared by expenses and staff payouts. */
export const spendFields = {
  branchId: z.uuid().openapi({ description: 'The branch the money was paid out at.' }),
  method: paymentMethodSchema,
  reference: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .optional()
    .openapi({ description: 'Bill or invoice number, UPI transaction id, cheque number...' }),
  paidAt: z.iso
    .datetime({ offset: true })
    .optional()
    .openapi({
      description: `When the money was paid. Defaults to now; up to ${EXPENSE_BACKDATE_DAYS} days back.`,
    }),
};

export const recordExpenseBodySchema = z
  .object({
    ...spendFields,
    categoryId: z.uuid().openapi({ description: 'An active, non-system category.' }),
    amountPaise: z
      .number()
      .int()
      .min(1)
      .max(MAX_EXPENSE_PAISE)
      .openapi({ example: 45000, description: 'Paise, GST included.' }),
    gstPaise: z
      .number()
      .int()
      .min(0)
      .max(MAX_EXPENSE_PAISE)
      .default(0)
      .openapi({ description: "Input GST included in amountPaise, from the supplier's bill." }),
    payee: z.string().trim().min(1).max(120).optional().openapi({ example: 'City Power Ltd' }),
    description: z.string().trim().min(1).max(300).openapi({ example: 'Electricity bill, Nov' }),
  })
  .strict()
  .refine((body) => body.gstPaise <= body.amountPaise, {
    path: ['gstPaise'],
    message: 'must not exceed amountPaise',
  })
  .openapi('RecordExpenseRequest');

export const voidExpenseBodySchema = z
  .object({ reason: z.string().trim().min(1).max(300).openapi({ example: 'Entered twice' }) })
  .strict()
  .openapi('VoidExpenseRequest');

export const expenseParamsSchema = z.object({ gymId: z.uuid(), expenseId: z.uuid() });

export const listExpensesQuerySchema = z
  .object({
    branchId: z.uuid().optional(),
    categoryId: z.uuid().optional(),
    kind: expenseKindSchema.optional(),
    staffId: z.uuid().optional().openapi({ description: 'Payouts to this staff member.' }),
    from: calendarDate.optional().openapi({ description: 'First spend date (inclusive).' }),
    to: calendarDate.optional().openapi({ description: 'Last spend date (inclusive).' }),
    status: z.enum(['LIVE', 'VOIDED', 'ALL']).default('LIVE'),
    ...paginationQuery,
  })
  .strict()
  .superRefine((query, ctx) => {
    if (!query.from || !query.to) return;
    if (query.from > query.to) {
      ctx.addIssue({ code: 'custom', path: ['to'], message: 'must not be before from' });
    } else if (daysBetween(query.from, query.to) >= MAX_EXPENSE_RANGE_DAYS) {
      ctx.addIssue({
        code: 'custom',
        path: ['to'],
        message: `range must be at most ${MAX_EXPENSE_RANGE_DAYS} days`,
      });
    }
  });

export type RecordExpenseBody = z.infer<typeof recordExpenseBodySchema>;
export type VoidExpenseBody = z.infer<typeof voidExpenseBodySchema>;
export type ListExpensesQuery = z.infer<typeof listExpensesQuerySchema>;
