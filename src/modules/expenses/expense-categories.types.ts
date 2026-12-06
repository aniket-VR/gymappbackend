import type { ExpenseCategory } from '../../generated/prisma/client.js';
import { z } from '../../utils/zod.js';
import { planStatusSchema } from '../plans/plans.validation.js';

export const expenseKindSchema = z
  .enum(['GENERAL', 'SALARY', 'PT_COMMISSION'])
  .openapi('ExpenseKind', { description: 'SALARY / PT_COMMISSION: payouts to staff.' });

export const expenseCategorySchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    systemKey: z.enum(['SALARY', 'PT_COMMISSION']).nullable().openapi({
      description: 'Set on the two system categories, which hold payouts only.',
    }),
    status: planStatusSchema,
    sortOrder: z.number().int(),
  })
  .openapi('ExpenseCategory');

export type ExpenseCategoryData = z.infer<typeof expenseCategorySchema>;

export function toCategoryData(category: ExpenseCategory): ExpenseCategoryData {
  return {
    id: category.id,
    name: category.name,
    systemKey: category.systemKey === 'GENERAL' ? null : category.systemKey,
    status: category.status,
    sortOrder: category.sortOrder,
  };
}

export const categoryResponseSchema = z
  .object({ data: expenseCategorySchema })
  .openapi('ExpenseCategoryResponse');
export const categoryListResponseSchema = z
  .object({ data: z.array(expenseCategorySchema) })
  .openapi('ExpenseCategoryListResponse');
