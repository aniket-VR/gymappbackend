import { paginationQuery } from '../../utils/pagination.js';
import { z } from '../../utils/zod.js';
import { paymentMethodSchema } from '../payments/payments.validation.js';
import { PLATFORM_FEATURES } from './billing.rules.js';

const calendarDate = z.iso.date().openapi({ example: '2026-04-01', description: 'YYYY-MM-DD' });

export const billingCycleSchema = z.enum(['MONTHLY', 'YEARLY']).openapi('BillingCycle');
export const platformFeatureSchema = z.enum(PLATFORM_FEATURES).openapi('PlatformFeature', {
  description:
    'REPORTS: reports besides the dashboard. REPORT_EXPORT: CSV downloads. SELF_CHECK_IN: ' +
    'member QR check-in. PUSH_NOTIFICATIONS: push to the member app.',
});
export const invoiceStatusSchema = z
  .enum(['OPEN', 'PAID', 'VOID'])
  .openapi('PlatformInvoiceStatus');
export const requestStatusSchema = z
  .enum(['OPEN', 'FULFILLED', 'DECLINED', 'CANCELLED'])
  .openapi('PlatformPlanRequestStatus');

const reason = z.string().trim().min(3).max(300);

// ----- Gym side (/gyms/:gymId/billing) ----------------------------------------------------------

export const invoiceParamsSchema = z.object({ gymId: z.uuid(), invoiceId: z.uuid() });
export const requestParamsSchema = z.object({ gymId: z.uuid(), requestId: z.uuid() });

export const gymInvoicesQuerySchema = z
  .object({ status: invoiceStatusSchema.optional(), ...paginationQuery })
  .strict();

export const gymRequestsQuerySchema = z
  .object({ status: requestStatusSchema.optional(), ...paginationQuery })
  .strict();

export const planRequestBodySchema = z
  .object({
    planId: z.uuid(),
    billingCycle: billingCycleSchema,
    note: z.string().trim().min(1).max(500).optional(),
  })
  .strict()
  .openapi('PlatformPlanRequestBody');

// ----- Platform admin (/admin) ------------------------------------------------------------------

export const adminPlanParamsSchema = z.object({ planId: z.uuid() });
export const adminGymParamsSchema = z.object({ gymId: z.uuid() });
export const adminInvoiceParamsSchema = z.object({ invoiceId: z.uuid() });
export const adminRequestParamsSchema = z.object({ requestId: z.uuid() });

const limit = (max: number, what: string) =>
  z
    .number()
    .int()
    .min(1)
    .max(max)
    .nullable()
    .openapi({ description: `Most ${what}; null = unlimited.` });

const planFields = {
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().min(1).max(500).nullable(),
  isPublic: z.boolean().openapi({ description: 'Listed to gym owners. Private: custom deals.' }),
  sortOrder: z.number().int().min(-1000).max(1000),
  maxBranches: limit(10_000, 'active branches'),
  maxActiveMembers: limit(10_000_000, 'members with a current or upcoming subscription'),
  maxStaff: limit(100_000, 'active staff logins, owners included'),
  features: z
    .array(platformFeatureSchema)
    .max(PLATFORM_FEATURES.length)
    .refine((list) => new Set(list).size === list.length, 'features must not repeat'),
  monthlyPricePaise: z
    .number()
    .int()
    .min(0)
    .max(100_000_000)
    .openapi({ example: 249900, description: 'Paise, GST included.' }),
  yearlyPricePaise: z
    .number()
    .int()
    .min(0)
    .max(1_000_000_000)
    .nullable()
    .openapi({ example: 2499000, description: 'Paise, GST included; null = not sold yearly.' }),
  gstRateBps: z
    .number()
    .int()
    .min(0)
    .max(2800)
    .openapi({ example: 1800, description: '18% = 1800.' }),
};

export const createPlatformPlanBodySchema = z
  .object({
    code: z
      .string()
      .regex(/^[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?$/, 'lowercase letters, digits and dashes')
      .openapi({ example: 'growth' }),
    ...planFields,
    description: planFields.description.optional(),
    isPublic: planFields.isPublic.default(true),
    sortOrder: planFields.sortOrder.default(0),
    features: planFields.features.default([]),
    yearlyPricePaise: planFields.yearlyPricePaise.default(null),
    gstRateBps: planFields.gstRateBps.default(1800),
  })
  .strict()
  .openapi('CreatePlatformPlanRequest');

export const updatePlatformPlanBodySchema = z
  .object({
    name: planFields.name.optional(),
    description: planFields.description.optional(),
    isPublic: planFields.isPublic.optional(),
    sortOrder: planFields.sortOrder.optional(),
    maxBranches: planFields.maxBranches.optional(),
    maxActiveMembers: planFields.maxActiveMembers.optional(),
    maxStaff: planFields.maxStaff.optional(),
    features: planFields.features.optional(),
    monthlyPricePaise: planFields.monthlyPricePaise.optional(),
    yearlyPricePaise: planFields.yearlyPricePaise.optional(),
    gstRateBps: planFields.gstRateBps.optional(),
    status: z.enum(['ACTIVE', 'ARCHIVED']).optional(),
    isTrialDefault: z.literal(true).optional().openapi({
      description: 'Makes this the tier new gyms try (the previous one stops being it).',
    }),
  })
  .strict()
  .refine((body) => Object.keys(body).length > 0, 'give at least one field')
  .openapi('UpdatePlatformPlanRequest');

export const adminInvoicesQuerySchema = z
  .object({
    gymId: z.uuid().optional(),
    status: invoiceStatusSchema.optional(),
    overdue: z
      .enum(['true', 'false'])
      .optional()
      .transform((v) => v === 'true')
      .openapi({ description: 'true: OPEN invoices past their due date.' }),
    ...paginationQuery,
  })
  .strict();

export const adminRequestsQuerySchema = z
  .object({
    gymId: z.uuid().optional(),
    status: requestStatusSchema.optional(),
    ...paginationQuery,
  })
  .strict();

export const issueInvoiceBodySchema = z
  .object({
    planId: z.uuid(),
    billingCycle: billingCycleSchema,
    periodStart: calendarDate.optional().openapi({
      description:
        "Defaults to the day after the gym's current access ends (today if it is read-only).",
    }),
    dueOn: calendarDate.optional().openapi({
      description: 'Defaults to the period start (today if that has passed).',
    }),
    discountPaise: z.number().int().min(0).max(1_000_000_000).default(0),
    discountReason: reason.optional(),
    planRequestId: z.uuid().optional().openapi({
      description: "The owner's open tier-change request this invoice answers (it is closed).",
    }),
  })
  .strict()
  .superRefine((body, ctx) => {
    if (body.discountPaise > 0 && !body.discountReason) {
      ctx.addIssue({
        code: 'custom',
        path: ['discountReason'],
        message: 'required with a discount',
      });
    }
  })
  .openapi('IssuePlatformInvoiceRequest');

export const recordInvoicePaymentBodySchema = z
  .object({
    method: paymentMethodSchema,
    reference: z.string().trim().min(1).max(100).optional(),
    paidOn: calendarDate.optional().openapi({ description: 'Defaults to today.' }),
  })
  .strict()
  .openapi('RecordPlatformPaymentRequest');

export const voidInvoiceBodySchema = z
  .object({ reason })
  .strict()
  .openapi('VoidPlatformInvoiceRequest');

export const declineRequestBodySchema = z
  .object({ reason })
  .strict()
  .openapi('DeclinePlatformPlanRequest');

export const updateGymBillingBodySchema = z
  .object({
    trialEndOn: calendarDate.optional().openapi({
      description: 'Extend (or shorten) the free trial: its last day.',
    }),
    graceDays: z.number().int().min(0).max(90).optional(),
    reason: reason.openapi({ description: 'Kept in the audit log.' }),
  })
  .strict()
  .refine((b) => b.trialEndOn !== undefined || b.graceDays !== undefined, {
    message: 'give trialEndOn or graceDays',
  })
  .openapi('UpdateGymBillingRequest');

export type GymInvoicesQuery = z.infer<typeof gymInvoicesQuerySchema>;
export type GymRequestsQuery = z.infer<typeof gymRequestsQuerySchema>;
export type PlanRequestBody = z.infer<typeof planRequestBodySchema>;
export type CreatePlatformPlanBody = z.infer<typeof createPlatformPlanBodySchema>;
export type UpdatePlatformPlanBody = z.infer<typeof updatePlatformPlanBodySchema>;
export type AdminInvoicesQuery = z.infer<typeof adminInvoicesQuerySchema>;
export type AdminRequestsQuery = z.infer<typeof adminRequestsQuerySchema>;
export type IssueInvoiceBody = z.infer<typeof issueInvoiceBodySchema>;
export type RecordInvoicePaymentBody = z.infer<typeof recordInvoicePaymentBodySchema>;
export type VoidInvoiceBody = z.infer<typeof voidInvoiceBodySchema>;
export type DeclineRequestBody = z.infer<typeof declineRequestBodySchema>;
export type UpdateGymBillingBody = z.infer<typeof updateGymBillingBodySchema>;
