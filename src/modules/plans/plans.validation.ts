import { paginationQuery } from '../../utils/pagination.js';
import { z } from '../../utils/zod.js';

// Limits mirror the CHECK constraints in the Phase 5 migration.
export const PLAN_LIMITS = {
  maxDays: 3650,
  maxMonths: 120,
  maxPricePaise: 100_000_000, // Rs 10,00,000
  maxAdmissionFeePaise: 10_000_000, // Rs 1,00,000
  maxGstRateBps: 4000, // 40%
  maxSessions: 10_000,
  maxPtSessions: 1000,
  maxFreezeDays: 365,
  maxFreezeCount: 52,
  maxSortOrder: 9999,
} as const;

/** Plans on sale at once; archived plans do not count. Keeps apps' plan pickers usable. */
export const MAX_ACTIVE_PLANS_PER_GYM = 100;

export const planStatusSchema = z.enum(['ACTIVE', 'ARCHIVED']).openapi('PlanStatus');
export const durationUnitSchema = z.enum(['DAY', 'MONTH']).openapi('PlanDurationUnit');

const int = (min: number, max: number) => z.number().int().min(min).max(max);

const nameField = z.string().trim().min(1).max(100).openapi({ example: 'Quarterly Unlimited' });
const descriptionField = z.string().trim().max(1000);
const durationValueField = int(1, PLAN_LIMITS.maxDays).openapi({
  description: `Number of units: 1-${PLAN_LIMITS.maxDays} days or 1-${PLAN_LIMITS.maxMonths} months.`,
  example: 3,
});
const pricePaiseField = int(0, PLAN_LIMITS.maxPricePaise).openapi({
  description: 'What the member pays, GST included, in paise (Rs 4,999 = 499900).',
  example: 499900,
});
const admissionFeePaiseField = int(0, PLAN_LIMITS.maxAdmissionFeePaise).openapi({
  description: 'One-time fee with a member’s first subscription, GST included, in paise.',
  example: 50000,
});
const gstRateBpsField = int(0, PLAN_LIMITS.maxGstRateBps).openapi({
  description: 'GST rate in basis points (1800 = 18%). 0 if the gym does not charge GST.',
  example: 1800,
});
const sessionLimitField = int(1, PLAN_LIMITS.maxSessions).openapi({
  description: 'Visits allowed during the plan; null = unlimited.',
  example: 12,
});
const ptSessionsField = int(0, PLAN_LIMITS.maxPtSessions).openapi({
  description: 'Personal-training sessions included.',
});
const freezeDaysField = int(0, PLAN_LIMITS.maxFreezeDays).openapi({
  description: 'Total days the member may pause the plan. Set together with freezeCountAllowed.',
});
const freezeCountField = int(0, PLAN_LIMITS.maxFreezeCount).openapi({
  description: 'How many separate times the plan may be paused.',
});
const sortOrderField = int(0, PLAN_LIMITS.maxSortOrder).openapi({
  description: 'Display order (ascending).',
});
const branchIdsField = z
  .array(z.uuid())
  .min(1)
  .max(100)
  .nullable()
  .transform((ids) => (ids ? [...new Set(ids)] : null))
  .openapi({ description: 'Branches where the plan is valid; null means every branch.' });

/** Terms whose validity depends on more than one field. */
export interface PlanTerms {
  durationValue: number;
  durationUnit: 'DAY' | 'MONTH';
  freezeDaysAllowed: number;
  freezeCountAllowed: number;
}

/** Cross-field rules, shared by request validation and the service (for merged PATCH state). */
export function planTermsIssues(terms: PlanTerms): { path: string; message: string }[] {
  const issues: { path: string; message: string }[] = [];
  if (terms.durationUnit === 'MONTH' && terms.durationValue > PLAN_LIMITS.maxMonths) {
    issues.push({
      path: 'durationValue',
      message: `a plan can last at most ${PLAN_LIMITS.maxMonths} months`,
    });
  }
  if ((terms.freezeDaysAllowed === 0) !== (terms.freezeCountAllowed === 0)) {
    issues.push({
      path: 'freezeCountAllowed',
      message: 'freezeDaysAllowed and freezeCountAllowed must both be 0 or both be positive',
    });
  }
  if (terms.freezeCountAllowed > terms.freezeDaysAllowed) {
    issues.push({
      path: 'freezeCountAllowed',
      message: 'each freeze lasts at least a day, so freezes cannot outnumber freeze days',
    });
  }
  return issues;
}

export const createPlanBodySchema = z
  .object({
    name: nameField,
    description: descriptionField.optional(),
    durationValue: durationValueField,
    durationUnit: durationUnitSchema,
    pricePaise: pricePaiseField,
    admissionFeePaise: admissionFeePaiseField.default(0),
    gstRateBps: gstRateBpsField.default(0),
    sessionLimit: sessionLimitField.nullable().default(null),
    ptSessionsIncluded: ptSessionsField.default(0),
    freezeDaysAllowed: freezeDaysField.default(0),
    freezeCountAllowed: freezeCountField.default(0),
    branchIds: branchIdsField.default(null),
    sortOrder: sortOrderField.default(0),
  })
  .strict()
  .superRefine((body, ctx) => {
    for (const issue of planTermsIssues(body)) {
      ctx.addIssue({ code: 'custom', path: [issue.path], message: issue.message });
    }
  })
  .openapi('CreatePlanRequest');

export const updatePlanBodySchema = z
  .object({
    name: nameField.optional(),
    description: descriptionField.nullable().optional(),
    status: planStatusSchema
      .optional()
      .openapi({ description: 'ARCHIVED stops selling the plan; ACTIVE restores it.' }),
    durationValue: durationValueField.optional(),
    durationUnit: durationUnitSchema.optional(),
    pricePaise: pricePaiseField.optional(),
    admissionFeePaise: admissionFeePaiseField.optional(),
    gstRateBps: gstRateBpsField.optional(),
    sessionLimit: sessionLimitField.nullable().optional(),
    ptSessionsIncluded: ptSessionsField.optional(),
    freezeDaysAllowed: freezeDaysField.optional(),
    freezeCountAllowed: freezeCountField.optional(),
    branchIds: branchIdsField.optional(),
    sortOrder: sortOrderField.optional(),
  })
  .strict()
  .refine((body) => Object.keys(body).length > 0, 'at least one field is required')
  .openapi('UpdatePlanRequest');

export const planParamsSchema = z.object({ gymId: z.uuid(), planId: z.uuid() });

export const listPlansQuerySchema = z
  .object({
    status: planStatusSchema.default('ACTIVE'),
    branchId: z
      .uuid()
      .optional()
      .openapi({ description: 'Only plans valid at this branch (including gym-wide plans).' }),
    ...paginationQuery,
  })
  .strict();

export type CreatePlanBody = z.infer<typeof createPlanBodySchema>;
export type UpdatePlanBody = z.infer<typeof updatePlanBodySchema>;
export type ListPlansQuery = z.infer<typeof listPlansQuerySchema>;
