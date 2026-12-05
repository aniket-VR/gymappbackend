import { splitInclusiveGst } from '../../utils/money.js';
import { paginationMetaSchema } from '../../utils/pagination.js';
import { z } from '../../utils/zod.js';
import type { PlanWithBranches } from './plans.repository.js';
import { durationUnitSchema, planStatusSchema } from './plans.validation.js';

const gstSplitSchema = z
  .object({ basePaise: z.number().int(), gstPaise: z.number().int() })
  .openapi('GstSplit');

export const planSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    description: z.string().nullable(),
    status: planStatusSchema,
    durationValue: z.number().int(),
    durationUnit: durationUnitSchema,
    pricePaise: z.number().int().openapi({ description: 'GST included.' }),
    admissionFeePaise: z.number().int().openapi({ description: 'GST included.' }),
    gstRateBps: z.number().int(),
    taxBreakdown: z
      .object({ price: gstSplitSchema, admissionFee: gstSplitSchema })
      .openapi({ description: 'Taxable value and GST contained in each amount.' }),
    sessionLimit: z.number().int().nullable(),
    ptSessionsIncluded: z.number().int(),
    freezeDaysAllowed: z.number().int(),
    freezeCountAllowed: z.number().int(),
    branchIds: z
      .array(z.uuid())
      .nullable()
      .openapi({ description: 'Branches where the plan is valid; null means every branch.' }),
    sortOrder: z.number().int(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .openapi('MembershipPlan');

export type PlanData = z.infer<typeof planSchema>;

export function toPlanData(plan: PlanWithBranches): PlanData {
  return {
    id: plan.id,
    name: plan.name,
    description: plan.description,
    status: plan.status,
    durationValue: plan.durationValue,
    durationUnit: plan.durationUnit,
    pricePaise: plan.pricePaise,
    admissionFeePaise: plan.admissionFeePaise,
    gstRateBps: plan.gstRateBps,
    taxBreakdown: {
      price: splitInclusiveGst(plan.pricePaise, plan.gstRateBps),
      admissionFee: splitInclusiveGst(plan.admissionFeePaise, plan.gstRateBps),
    },
    sessionLimit: plan.sessionLimit,
    ptSessionsIncluded: plan.ptSessionsIncluded,
    freezeDaysAllowed: plan.freezeDaysAllowed,
    freezeCountAllowed: plan.freezeCountAllowed,
    branchIds: plan.branches.length > 0 ? plan.branches.map((b) => b.branchId) : null,
    sortOrder: plan.sortOrder,
    createdAt: plan.createdAt.toISOString(),
    updatedAt: plan.updatedAt.toISOString(),
  };
}

export const planResponseSchema = z.object({ data: planSchema }).openapi('PlanResponse');
export const planListResponseSchema = z
  .object({ data: z.array(planSchema), meta: paginationMetaSchema })
  .openapi('PlanListResponse');
