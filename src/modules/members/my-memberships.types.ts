import { z } from '../../utils/zod.js';
import { memberSubscriptionSchema } from '../subscriptions/subscriptions.types.js';
import { memberStatusSchema } from './members.validation.js';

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
  })
  .openapi('MyMembership');

export type MyMembership = z.infer<typeof myMembershipSchema>;

export const myMembershipsResponseSchema = z
  .object({ data: z.array(myMembershipSchema) })
  .openapi('MyMembershipsResponse');

export const myMembershipParamsSchema = z.object({ memberId: z.uuid() });
