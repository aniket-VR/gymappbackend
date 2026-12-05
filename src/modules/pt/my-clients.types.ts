import { todayIn, toCalendarDate } from '../../utils/dates.js';
import { paginationMetaSchema, paginationQuery } from '../../utils/pagination.js';
import { z } from '../../utils/zod.js';
import { toMembershipSummary } from '../members/members.types.js';
import { memberGenderSchema } from '../members/members.validation.js';
import { MEMBERSHIP_STATUSES } from '../subscriptions/subscriptions.rules.js';
import { ageOn } from './pt.rules.js';
import type { ClientRow } from './my-clients.repository.js';
import { ptCreditCoreSchema } from './pt-credits.types.js';

/**
 * What a trainer sees about a client. Deliberately limited: no email, address, date of birth
 * (only age), emergency contact, staff notes or payments.
 */
export const clientSchema = z
  .object({
    id: z.uuid(),
    memberNumber: z.number().int(),
    fullName: z.string(),
    phone: z.string(),
    gender: memberGenderSchema.nullable(),
    age: z.number().int().nullable(),
    homeBranchId: z.uuid(),
    membership: z
      .object({ status: z.enum(MEMBERSHIP_STATUSES), endDate: z.iso.date().nullable() })
      .openapi('ClientMembership'),
    assignedToMe: z.boolean(),
    openPtCredits: z
      .number()
      .int()
      .openapi({ description: 'PT credits with sessions left with me.' }),
  })
  .openapi('TrainerClient');

export type ClientData = z.infer<typeof clientSchema>;

export function toClientData(member: ClientRow, staffId: string): ClientData {
  const dob = toCalendarDate(member.dateOfBirth);
  const membership = toMembershipSummary(member);
  return {
    id: member.id,
    memberNumber: member.memberNumber,
    fullName: member.fullName,
    phone: member.phone,
    gender: member.gender,
    age: dob ? ageOn(dob, todayIn('UTC')) : null,
    homeBranchId: member.homeBranchId,
    membership: { status: membership.status, endDate: membership.endDate },
    assignedToMe: member.assignedTrainerStaffId === staffId,
    openPtCredits: member.ptCredits.length,
  };
}

export const clientDetailSchema = clientSchema
  .extend({
    ptCredits: z
      .array(ptCreditCoreSchema)
      .openapi({ description: 'PT credits with me as trainer, newest first.' }),
  })
  .openapi('TrainerClientDetail');

export const clientListResponseSchema = z
  .object({ data: z.array(clientSchema), meta: paginationMetaSchema })
  .openapi('TrainerClientListResponse');
export const clientDetailResponseSchema = z
  .object({ data: clientDetailSchema })
  .openapi('TrainerClientDetailResponse');

export const listClientsQuerySchema = z
  .object({ search: z.string().trim().min(1).max(100).optional(), ...paginationQuery })
  .strict();
export const clientParamsSchema = z.object({ gymId: z.uuid(), memberId: z.uuid() });

export type ListClientsQuery = z.infer<typeof listClientsQuerySchema>;
