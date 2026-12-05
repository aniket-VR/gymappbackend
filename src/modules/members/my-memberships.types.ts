import { z } from '../../utils/zod.js';
import { saleBalanceFields } from '../payments/sale-balance.js';
import { ptCreditStatusSchema } from '../pt/pt-credits.types.js';
import { memberSubscriptionSchema } from '../subscriptions/subscriptions.types.js';
import { memberStatusSchema } from './members.validation.js';

/** A PT credit as the member sees it: no prices, trainer notes or void details. */
export const myPtCreditSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    source: z.enum(['PACKAGE', 'PLAN']),
    trainerName: z.string(),
    status: ptCreditStatusSchema,
    sessionsTotal: z.number().int(),
    sessionsUsed: z.number().int(),
    sessionsLeft: z.number().int(),
    startDate: z.iso.date(),
    endDate: z.iso.date(),
    sessionDates: z.array(z.iso.date()).openapi({ description: 'Sessions used, newest first.' }),
    totalPaise: z.number().int().openapi({ description: 'Amount charged (0 when in a plan).' }),
    ...saleBalanceFields,
  })
  .openapi('MyPtCredit');

export type MyPtCredit = z.infer<typeof myPtCreditSchema>;

/** One gym membership as the member app shows it: no staff notes or internal pricing details. */
export const myMembershipSchema = z
  .object({
    memberId: z.uuid(),
    memberNumber: z.number().int(),
    fullName: z.string(),
    status: memberStatusSchema,
    gym: z.object({ id: z.uuid(), name: z.string() }),
    homeBranch: z.object({ id: z.uuid(), name: z.string() }),
    subscriptions: z.array(memberSubscriptionSchema),
    ptCredits: z.array(myPtCreditSchema),
  })
  .openapi('MyMembership');

export type MyMembership = z.infer<typeof myMembershipSchema>;

export const myMembershipsResponseSchema = z
  .object({ data: z.array(myMembershipSchema) })
  .openapi('MyMembershipsResponse');

export const myMembershipParamsSchema = z.object({ memberId: z.uuid() });
