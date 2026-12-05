import { dateString, todayIn, toCalendarDate } from '../../utils/dates.js';
import { paginationMetaSchema } from '../../utils/pagination.js';
import { z } from '../../utils/zod.js';
import {
  MEMBERSHIP_STATUSES,
  type MembershipStatus,
  pickCurrent,
  subscriptionStatus,
} from '../subscriptions/subscriptions.rules.js';
import type { MemberWithCurrent } from './members.repository.js';
import { memberGenderSchema, memberStatusSchema } from './members.validation.js';

export const membershipSummarySchema = z
  .object({
    status: z.enum(MEMBERSHIP_STATUSES).openapi('MembershipStatus', {
      description:
        'ACTIVE/FROZEN: a subscription is running today. UPCOMING: the next one has not started. ' +
        'EXPIRED: only past subscriptions. NONE: never bought a plan.',
    }),
    subscriptionId: z.uuid().nullable(),
    planName: z.string().nullable(),
    startDate: z.iso.date().nullable(),
    endDate: z.iso.date().nullable(),
  })
  .openapi('MembershipSummary');

export const memberSchema = z
  .object({
    id: z.uuid(),
    memberNumber: z.number().int(),
    fullName: z.string(),
    phone: z.string(),
    email: z.string().nullable(),
    gender: memberGenderSchema.nullable(),
    dateOfBirth: z.iso.date().nullable(),
    address: z.string().nullable(),
    emergencyContactName: z.string().nullable(),
    emergencyContactPhone: z.string().nullable(),
    notes: z.string().nullable(),
    homeBranchId: z.uuid(),
    joinedOn: z.iso.date(),
    status: memberStatusSchema,
    archivedAt: z.iso.datetime().nullable(),
    assignedTrainer: z
      .object({ staffId: z.uuid(), fullName: z.string() })
      .nullable()
      .openapi({ description: 'General trainer (independent of PT).' }),
    appLinked: z.boolean().openapi({ description: 'Linked to a GymConnect app account.' }),
    linkedAt: z.iso.datetime().nullable(),
    membership: membershipSummarySchema,
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .openapi('Member');

export type MemberData = z.infer<typeof memberSchema>;
export type MembershipSummary = z.infer<typeof membershipSummarySchema>;

/** The member's current subscription, judged in each subscription's own branch time zone. */
export function currentMembership(member: MemberWithCurrent): {
  status: MembershipStatus;
  sub: MemberWithCurrent['subscriptions'][number] | null;
} {
  const candidates = member.subscriptions.map((sub) => {
    const startDate = dateString(sub.startDate);
    const status = subscriptionStatus(
      {
        startDate,
        endDate: dateString(sub.endDate),
        cancelled: sub.cancelledAt !== null,
        freezes: sub.freezes.map((f) => ({
          startDate: dateString(f.startDate),
          endDate: dateString(f.endDate),
        })),
      },
      todayIn(sub.branch.timezone),
    );
    return { sub, status, startDate };
  });
  return pickCurrent(candidates, member._count.subscriptions > 0);
}

export function toMembershipSummary(member: MemberWithCurrent): MembershipSummary {
  const { status, sub } = currentMembership(member);
  return {
    status,
    subscriptionId: sub?.id ?? null,
    planName: sub?.planName ?? null,
    startDate: sub ? dateString(sub.startDate) : null,
    endDate: sub ? dateString(sub.endDate) : null,
  };
}

export function toMemberData(member: MemberWithCurrent): MemberData {
  return {
    id: member.id,
    memberNumber: member.memberNumber,
    fullName: member.fullName,
    phone: member.phone,
    email: member.email,
    gender: member.gender,
    dateOfBirth: toCalendarDate(member.dateOfBirth),
    address: member.address,
    emergencyContactName: member.emergencyContactName,
    emergencyContactPhone: member.emergencyContactPhone,
    notes: member.notes,
    homeBranchId: member.homeBranchId,
    joinedOn: dateString(member.joinedOn),
    status: member.status,
    archivedAt: member.archivedAt?.toISOString() ?? null,
    assignedTrainer: member.assignedTrainer
      ? { staffId: member.assignedTrainer.id, fullName: member.assignedTrainer.user.fullName }
      : null,
    appLinked: member.userId !== null,
    linkedAt: member.linkedAt?.toISOString() ?? null,
    membership: toMembershipSummary(member),
    createdAt: member.createdAt.toISOString(),
    updatedAt: member.updatedAt.toISOString(),
  };
}

export const memberResponseSchema = z.object({ data: memberSchema }).openapi('MemberResponse');
export const memberListResponseSchema = z
  .object({ data: z.array(memberSchema), meta: paginationMetaSchema })
  .openapi('MemberListResponse');
