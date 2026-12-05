import { paginationQuery } from '../../utils/pagination.js';
import { z } from '../../utils/zod.js';

/** Staff without discounts:unlimited may discount up to this share of the amount (10%). */
export const MAX_DISCOUNT_BPS_WITHOUT_APPROVAL = 1000;
/** How far a sale may be back-dated (e.g. recording paper sales) or scheduled ahead. */
export const START_DATE_WINDOW = { pastDays: 365, futureDays: 180 } as const;

const calendarDate = z.iso.date().openapi({ example: '2026-04-01', description: 'YYYY-MM-DD' });

export const sellSubscriptionBodySchema = z
  .object({
    planId: z.uuid(),
    branchId: z.uuid().optional().openapi({
      description:
        "Selling branch; defaults to the member's home branch. The plan must be valid there.",
    }),
    startDate: calendarDate.optional().openapi({
      description:
        'Defaults to the day after the member’s current subscription ends (a renewal), or today. ' +
        `Between ${START_DATE_WINDOW.pastDays} days ago and ${START_DATE_WINDOW.futureDays} days ahead.`,
    }),
    discountPaise: z
      .number()
      .int()
      .min(0)
      .max(110_000_000)
      .default(0)
      .openapi({
        description:
          'Off the GST-inclusive amount (plan price + admission fee). Above ' +
          `${MAX_DISCOUNT_BPS_WITHOUT_APPROVAL / 100}% needs the discounts:unlimited permission.`,
      }),
    discountReason: z.string().trim().min(1).max(200).optional(),
  })
  .strict()
  .refine((body) => body.discountPaise === 0 || body.discountReason !== undefined, {
    path: ['discountReason'],
    message: 'is required when giving a discount',
  })
  .openapi('SellSubscriptionRequest');

export const freezeBodySchema = z
  .object({
    startDate: calendarDate.optional().openapi({ description: 'Defaults to today.' }),
    days: z.number().int().min(1).max(365),
    reason: z.string().trim().min(1).max(200).optional().openapi({ example: 'Travelling' }),
  })
  .strict()
  .openapi('FreezeSubscriptionRequest');

export const cancelBodySchema = z
  .object({
    reason: z.string().trim().min(1).max(500).openapi({ example: 'Moved to another city' }),
  })
  .strict()
  .openapi('CancelSubscriptionRequest');

export const subscriptionParamsSchema = z.object({ gymId: z.uuid(), subscriptionId: z.uuid() });
export const freezeParamsSchema = z.object({
  gymId: z.uuid(),
  subscriptionId: z.uuid(),
  freezeId: z.uuid(),
});

export const listSubscriptionsQuerySchema = z.object({ ...paginationQuery }).strict();

export type SellSubscriptionBody = z.infer<typeof sellSubscriptionBodySchema>;
export type FreezeBody = z.infer<typeof freezeBodySchema>;
export type CancelBody = z.infer<typeof cancelBodySchema>;
export type ListSubscriptionsQuery = z.infer<typeof listSubscriptionsQuerySchema>;
