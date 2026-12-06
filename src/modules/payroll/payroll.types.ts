import { z } from '../../utils/zod.js';
import { PAYOUT_STATUSES } from '../expenses/expenses.rules.js';

const roleSchema = z.enum(['OWNER', 'MANAGER', 'RECEPTIONIST', 'TRAINER']);
export const payoutStatusSchema = z.enum(PAYOUT_STATUSES).openapi('PayoutStatus', {
  description:
    'Payouts for the month against what was earned. NOT_DUE: nothing earned (and nothing paid).',
});

export const staffPaySchema = z
  .object({
    staffId: z.uuid(),
    fullName: z.string(),
    role: roleSchema,
    monthlySalaryPaise: z.number().int().nullable(),
    ptSessionRatePaise: z.number().int().nullable(),
    updatedAt: z.iso.datetime().nullable(),
  })
  .openapi('StaffPay');

export const payrollRowSchema = z
  .object({
    staffId: z.uuid(),
    fullName: z.string(),
    role: roleSchema,
    staffStatus: z.enum(['ACTIVE', 'REVOKED']),
    employed: z.boolean().openapi({ description: 'Employed during any part of the month.' }),
    salaryPaise: z.number().int().openapi({
      description: 'Monthly salary due for the month (0 if not employed or no salary set).',
    }),
    paidPaise: z.number().int(),
    duePaise: z.number().int(),
    status: payoutStatusSchema,
  })
  .openapi('PayrollRow');

export const commissionRowSchema = z
  .object({
    staffId: z.uuid(),
    fullName: z.string(),
    role: roleSchema,
    ratePaise: z.number().int().nullable().openapi({ description: 'Current rate per session.' }),
    sessions: z.number().int().openapi({ description: 'Sessions delivered (not voided).' }),
    earnedPaise: z
      .number()
      .int()
      .openapi({ description: 'Sum of the rate in force when each session was logged.' }),
    paidPaise: z.number().int(),
    duePaise: z.number().int(),
    status: payoutStatusSchema,
  })
  .openapi('CommissionRow');

const totalsSchema = z.object({
  earnedPaise: z.number().int(),
  paidPaise: z.number().int(),
  duePaise: z.number().int(),
});

export type StaffPayData = z.infer<typeof staffPaySchema>;
export type PayrollRow = z.infer<typeof payrollRowSchema>;
export type CommissionRow = z.infer<typeof commissionRowSchema>;
export type PayTotals = z.infer<typeof totalsSchema>;

export const myPaySchema = z
  .object({
    month: z.string(),
    salary: z.object({
      monthlySalaryPaise: z.number().int().nullable(),
      salaryPaise: z.number().int(),
      paidPaise: z.number().int(),
      duePaise: z.number().int(),
      status: payoutStatusSchema,
    }),
    commission: z.object({
      ratePaise: z.number().int().nullable(),
      sessions: z.number().int(),
      earnedPaise: z.number().int(),
      paidPaise: z.number().int(),
      duePaise: z.number().int(),
      status: payoutStatusSchema,
    }),
  })
  .openapi('MyPay');

export type MyPayData = z.infer<typeof myPaySchema>;

export const staffPayResponseSchema = z
  .object({ data: staffPaySchema })
  .openapi('StaffPayResponse');
export const payrollResponseSchema = z
  .object({
    data: z.array(payrollRowSchema),
    meta: z.object({ month: z.string(), totals: totalsSchema }),
  })
  .openapi('PayrollResponse');
export const commissionResponseSchema = z
  .object({
    data: z.array(commissionRowSchema),
    meta: z.object({ month: z.string(), totals: totalsSchema }),
  })
  .openapi('CommissionStatementResponse');
export const myPayResponseSchema = z.object({ data: myPaySchema }).openapi('MyPayResponse');
