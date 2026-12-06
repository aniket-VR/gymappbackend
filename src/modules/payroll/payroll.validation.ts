import { z } from '../../utils/zod.js';
import { MAX_EXPENSE_PAISE, spendFields } from '../expenses/expenses.validation.js';

export const MAX_MONTHLY_SALARY_PAISE = 100_000_000;
export const MAX_PT_SESSION_RATE_PAISE = 10_000_000;

export const payMonthSchema = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'must be YYYY-MM')
  .openapi({ example: '2026-11', description: 'Pay month, YYYY-MM.' });

export const staffPayParamsSchema = z.object({ gymId: z.uuid(), staffId: z.uuid() });

export const updatePayBodySchema = z
  .object({
    monthlySalaryPaise: z
      .number()
      .int()
      .min(0)
      .max(MAX_MONTHLY_SALARY_PAISE)
      .nullable()
      .openapi({ example: 2500000, description: 'Fixed monthly salary; null if none.' }),
    ptSessionRatePaise: z.number().int().min(0).max(MAX_PT_SESSION_RATE_PAISE).nullable().openapi({
      example: 30000,
      description:
        'PT commission per session delivered; null if none. Applies to sessions logged from now on.',
    }),
  })
  .strict()
  .openapi('UpdateStaffPayRequest');

export const monthQuerySchema = z.object({ month: payMonthSchema }).strict();

export const payoutBodySchema = z
  .object({
    staffId: z.uuid(),
    month: payMonthSchema.openapi({
      description: 'The month this payout is for; not a future one.',
    }),
    amountPaise: z.number().int().min(1).max(MAX_EXPENSE_PAISE),
    ...spendFields,
    note: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .optional()
      .openapi({ example: 'Includes Diwali bonus' }),
  })
  .strict()
  .openapi('StaffPayoutRequest');

export type UpdatePayBody = z.infer<typeof updatePayBodySchema>;
export type MonthQuery = z.infer<typeof monthQuerySchema>;
export type PayoutBody = z.infer<typeof payoutBodySchema>;
