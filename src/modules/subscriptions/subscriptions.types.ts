import { dateString, todayIn } from '../../utils/dates.js';
import { splitInclusiveGst } from '../../utils/money.js';
import { paginationMetaSchema } from '../../utils/pagination.js';
import { z } from '../../utils/zod.js';
import { saleBalance, saleBalanceFields } from '../payments/sale-balance.js';
import type { SubscriptionWithDetails } from './subscriptions.repository.js';
import {
  freezeUsage,
  rangeDays,
  SUBSCRIPTION_STATUSES,
  subscriptionStatus,
} from './subscriptions.rules.js';

export const subscriptionStatusSchema = z.enum(SUBSCRIPTION_STATUSES).openapi('SubscriptionStatus');

const freezeSchema = z
  .object({
    id: z.uuid(),
    startDate: z.iso.date(),
    endDate: z.iso.date(),
    days: z.number().int(),
    reason: z.string().nullable(),
  })
  .openapi('SubscriptionFreeze');

/** What the member app shows: no staff notes, discount reasons or staff identities. */
export const memberSubscriptionSchema = z
  .object({
    id: z.uuid(),
    planName: z.string(),
    branchName: z.string(),
    status: subscriptionStatusSchema,
    durationValue: z.number().int(),
    durationUnit: z.enum(['DAY', 'MONTH']),
    startDate: z.iso.date(),
    endDate: z.iso.date().openapi({ description: 'Last day, including days added by freezes.' }),
    totalPaise: z.number().int().openapi({ description: 'Amount charged, GST included.' }),
    ...saleBalanceFields,
    sessionLimit: z
      .number()
      .int()
      .nullable()
      .openapi({ description: 'Visits allowed; null = unlimited.' }),
    sessionsUsed: z
      .number()
      .int()
      .openapi({ description: 'Check-ins counted so far (voided excluded).' }),
    ptSessionsIncluded: z.number().int(),
    freeze: z
      .object({
        daysAllowed: z.number().int(),
        countAllowed: z.number().int(),
        daysUsed: z.number().int(),
        countUsed: z.number().int(),
      })
      .openapi('FreezeAllowance'),
    freezes: z.array(freezeSchema),
    cancelledAt: z.iso.datetime().nullable(),
  })
  .openapi('MemberAppSubscription');

export const subscriptionSchema = memberSubscriptionSchema
  .extend({
    memberId: z.uuid(),
    planId: z.uuid(),
    branchId: z.uuid(),
    allowedBranchIds: z.array(z.uuid()).openapi({
      description:
        'Branches the plan allowed when sold; empty = every branch. Checked at check-in.',
    }),
    pricePaise: z.number().int(),
    admissionFeePaise: z.number().int(),
    discountPaise: z.number().int(),
    discountReason: z.string().nullable(),
    gstRateBps: z.number().int(),
    taxBreakdown: z
      .object({ basePaise: z.number().int(), gstPaise: z.number().int() })
      .openapi({ description: 'Taxable value and GST contained in totalPaise.' }),
    baseEndDate: z.iso.date().openapi({ description: 'End date from the plan duration alone.' }),
    soldById: z.uuid().nullable(),
    cancelReason: z.string().nullable(),
    createdAt: z.iso.datetime(),
  })
  .openapi('Subscription');

export type MemberSubscriptionData = z.infer<typeof memberSubscriptionSchema>;
export type SubscriptionData = z.infer<typeof subscriptionSchema>;

type SubscriptionCore = Omit<SubscriptionWithDetails, 'member'>;

export function toMemberSubscriptionData(sub: SubscriptionCore): MemberSubscriptionData {
  const freezes = sub.freezes.map((f) => ({
    id: f.id,
    startDate: dateString(f.startDate),
    endDate: dateString(f.endDate),
    reason: f.reason,
  }));
  const startDate = dateString(sub.startDate);
  const endDate = dateString(sub.endDate);
  const usage = freezeUsage(freezes);
  return {
    id: sub.id,
    planName: sub.planName,
    branchName: sub.branch.name,
    status: subscriptionStatus(
      { startDate, endDate, cancelled: sub.cancelledAt !== null, freezes },
      todayIn(sub.branch.timezone),
    ),
    durationValue: sub.durationValue,
    durationUnit: sub.durationUnit,
    startDate,
    endDate,
    totalPaise: sub.totalPaise,
    ...saleBalance({
      totalPaise: sub.totalPaise,
      amountPaidPaise: sub.amountPaidPaise,
      cancelled: sub.cancelledAt !== null,
    }),
    sessionLimit: sub.sessionLimit,
    sessionsUsed: sub._count.checkIns,
    ptSessionsIncluded: sub.ptSessionsIncluded,
    freeze: {
      daysAllowed: sub.freezeDaysAllowed,
      countAllowed: sub.freezeCountAllowed,
      daysUsed: usage.daysUsed,
      countUsed: usage.countUsed,
    },
    freezes: freezes.map((f) => ({ ...f, days: rangeDays(f) })),
    cancelledAt: sub.cancelledAt?.toISOString() ?? null,
  };
}

export function toSubscriptionData(sub: SubscriptionCore): SubscriptionData {
  return {
    ...toMemberSubscriptionData(sub),
    memberId: sub.memberId,
    planId: sub.planId,
    branchId: sub.branchId,
    allowedBranchIds: sub.allowedBranchIds,
    pricePaise: sub.pricePaise,
    admissionFeePaise: sub.admissionFeePaise,
    discountPaise: sub.discountPaise,
    discountReason: sub.discountReason,
    gstRateBps: sub.gstRateBps,
    taxBreakdown: splitInclusiveGst(sub.totalPaise, sub.gstRateBps),
    baseEndDate: dateString(sub.baseEndDate),
    soldById: sub.soldById,
    cancelReason: sub.cancelReason,
    createdAt: sub.createdAt.toISOString(),
  };
}

export const subscriptionResponseSchema = z
  .object({ data: subscriptionSchema })
  .openapi('SubscriptionResponse');
export const subscriptionListResponseSchema = z
  .object({ data: z.array(subscriptionSchema), meta: paginationMetaSchema })
  .openapi('SubscriptionListResponse');
