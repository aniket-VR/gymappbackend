import { dateString } from '../../utils/dates.js';
import { paginationMetaSchema } from '../../utils/pagination.js';
import { z } from '../../utils/zod.js';
import { subscriptionStatusSchema } from '../subscriptions/subscriptions.types.js';
import type { CheckInWithDetails } from './attendance.repository.js';
import { CHECK_IN_REFUSALS } from './attendance.rules.js';

export const checkInRefusalSchema = z.enum(CHECK_IN_REFUSALS).openapi('CheckInRefusal');
const checkInMethodSchema = z.enum(['DESK', 'QR']).openapi('CheckInMethod', {
  description: 'DESK: by staff. QR: the member scanned the branch code in the app.',
});

export const checkInSchema = z
  .object({
    id: z.uuid(),
    memberId: z.uuid(),
    member: z.object({ fullName: z.string(), memberNumber: z.number().int() }),
    branchId: z.uuid(),
    branchName: z.string(),
    subscriptionId: z.uuid().nullable().openapi({
      description: 'Counted against this subscription. Null only for an override without one.',
    }),
    planName: z.string().nullable(),
    visitDate: z.iso.date().openapi({ description: "In the branch's time zone." }),
    checkedInAt: z.iso.datetime(),
    method: checkInMethodSchema,
    recordedBy: z.object({ userId: z.uuid(), fullName: z.string() }).nullable(),
    override: z
      .object({ refusal: checkInRefusalSchema, reason: z.string() })
      .nullable()
      .openapi({ description: 'Set when OWNER/MANAGER let in a member the rules refused.' }),
    voided: z.boolean(),
    voidedAt: z.iso.datetime().nullable(),
    voidReason: z.string().nullable(),
  })
  .openapi('CheckIn');

export type CheckInData = z.infer<typeof checkInSchema>;

export function toCheckInData(row: CheckInWithDetails): CheckInData {
  return {
    id: row.id,
    memberId: row.memberId,
    member: { fullName: row.member.fullName, memberNumber: row.member.memberNumber },
    branchId: row.branchId,
    branchName: row.branch.name,
    subscriptionId: row.subscriptionId,
    planName: row.subscription?.planName ?? null,
    visitDate: dateString(row.visitDate),
    checkedInAt: row.checkedInAt.toISOString(),
    method: row.method,
    recordedBy:
      row.recordedById && row.recordedBy
        ? { userId: row.recordedById, fullName: row.recordedBy.fullName }
        : null,
    override:
      row.overrideCode && row.overrideReason
        ? {
            refusal: checkInRefusalSchema.parse(row.overrideCode),
            reason: row.overrideReason,
          }
        : null,
    voided: row.voidedAt !== null,
    voidedAt: row.voidedAt?.toISOString() ?? null,
    voidReason: row.voidReason,
  };
}

const membershipAtCheckInSchema = z
  .object({
    subscriptionId: z.uuid(),
    planName: z.string(),
    status: subscriptionStatusSchema,
    startDate: z.iso.date(),
    endDate: z.iso.date(),
    sessionLimit: z.number().int().nullable(),
    sessionsUsed: z.number().int(),
  })
  .openapi('MembershipAtCheckIn');

export type MembershipAtCheckIn = z.infer<typeof membershipAtCheckInSchema>;

export const eligibilitySchema = z
  .object({
    memberId: z.uuid(),
    branchId: z.uuid(),
    visitDate: z.iso.date(),
    allowed: z.boolean(),
    refusal: checkInRefusalSchema.nullable(),
    message: z.string().nullable(),
    canOverride: z
      .boolean()
      .openapi({ description: 'Whether the caller may let the member in anyway.' }),
    alreadyCheckedIn: checkInSchema.nullable().openapi({
      description: "Today's check-in, if the member already has one (then allowed is false).",
    }),
    membership: membershipAtCheckInSchema
      .nullable()
      .openapi({ description: 'The running subscription (or the next one), if any.' }),
  })
  .openapi('CheckInEligibility');

export type EligibilityData = z.infer<typeof eligibilitySchema>;

export const checkInCodeSchema = z
  .object({
    branchId: z.uuid(),
    code: z.string().openapi({ description: 'Show it as a QR code.' }),
    refreshAt: z.iso.datetime().openapi({ description: 'Fetch the next code at this time.' }),
    expiresAt: z.iso.datetime().openapi({ description: 'Last moment this code is accepted.' }),
  })
  .openapi('CheckInCode');

/** The member app's view of a visit. */
export const myCheckInSchema = z
  .object({
    id: z.uuid(),
    memberId: z.uuid(),
    gymName: z.string(),
    branchName: z.string(),
    visitDate: z.iso.date(),
    checkedInAt: z.iso.datetime(),
    method: checkInMethodSchema,
  })
  .openapi('MyCheckIn');

export type MyCheckInData = z.infer<typeof myCheckInSchema>;

export const selfCheckInResultSchema = myCheckInSchema
  .extend({ membership: membershipAtCheckInSchema.omit({ subscriptionId: true }).nullable() })
  .openapi('SelfCheckInResult');

export type SelfCheckInResult = z.infer<typeof selfCheckInResultSchema>;

export const checkInResponseSchema = z.object({ data: checkInSchema }).openapi('CheckInResponse');
export const checkInListResponseSchema = z
  .object({ data: z.array(checkInSchema), meta: paginationMetaSchema })
  .openapi('CheckInListResponse');
export const eligibilityResponseSchema = z
  .object({ data: eligibilitySchema })
  .openapi('CheckInEligibilityResponse');
export const checkInCodeResponseSchema = z
  .object({ data: checkInCodeSchema })
  .openapi('CheckInCodeResponse');
export const selfCheckInResponseSchema = z
  .object({ data: selfCheckInResultSchema })
  .openapi('SelfCheckInResponse');
export const myCheckInListResponseSchema = z
  .object({ data: z.array(myCheckInSchema), meta: paginationMetaSchema })
  .openapi('MyCheckInListResponse');
