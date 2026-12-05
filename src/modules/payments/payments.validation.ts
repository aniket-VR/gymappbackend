import { daysBetween } from '../../utils/dates.js';
import { paginationQuery } from '../../utils/pagination.js';
import { z } from '../../utils/zod.js';
import { PAYMENT_BACKDATE_DAYS } from './payments.rules.js';

/** Longest date range one payment list query may cover. */
export const MAX_LIST_RANGE_DAYS = 366;
export const MAX_PAYMENT_PAISE = 100_000_000;

export const paymentMethodSchema = z
  .enum(['CASH', 'UPI', 'CARD', 'BANK_TRANSFER', 'CHEQUE', 'OTHER'])
  .openapi('PaymentMethod');
export const paymentKindSchema = z
  .enum(['PAYMENT', 'REFUND'])
  .openapi('PaymentKind', { description: 'REFUND: money paid back to the member.' });

const calendarDate = z.iso.date().openapi({ example: '2026-04-01', description: 'YYYY-MM-DD' });

/** Exactly one sale: a subscription or a PT credit (PT package sale). */
const saleFields = {
  subscriptionId: z.uuid().optional(),
  ptCreditId: z.uuid().optional(),
};
const oneSale = (body: { subscriptionId?: string | undefined; ptCreditId?: string | undefined }) =>
  (body.subscriptionId === undefined) !== (body.ptCreditId === undefined);
const oneSaleIssue = {
  path: ['subscriptionId'],
  message: 'give exactly one of subscriptionId and ptCreditId',
};

const moneyFields = {
  amountPaise: z
    .number()
    .int()
    .min(1)
    .max(MAX_PAYMENT_PAISE)
    .openapi({ example: 150000, description: 'Paise, GST included.' }),
  method: paymentMethodSchema,
  reference: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .optional()
    .openapi({ description: 'UPI transaction id, card slip or cheque number...' }),
  paidAt: z.iso
    .datetime({ offset: true })
    .optional()
    .openapi({
      description: `When the money changed hands. Defaults to now; up to ${PAYMENT_BACKDATE_DAYS} days back.`,
    }),
  branchId: z.uuid().optional().openapi({
    description: "Where it was received or paid out. Defaults to the sale's branch (or yours).",
  }),
};

export const collectPaymentBodySchema = z
  .object({
    ...saleFields,
    ...moneyFields,
    note: z.string().trim().min(1).max(300).optional().openapi({ description: 'Staff-only.' }),
  })
  .strict()
  .refine(oneSale, oneSaleIssue)
  .openapi('CollectPaymentRequest');

export const refundBodySchema = z
  .object({
    ...saleFields,
    ...moneyFields,
    reason: z.string().trim().min(1).max(300).openapi({ example: 'Membership cancelled' }),
  })
  .strict()
  .refine(oneSale, oneSaleIssue)
  .openapi('RefundRequest');

export const voidPaymentBodySchema = z
  .object({ reason: z.string().trim().min(1).max(300).openapi({ example: 'Entered twice' }) })
  .strict()
  .openapi('VoidPaymentRequest');

export const paymentParamsSchema = z.object({ gymId: z.uuid(), paymentId: z.uuid() });

export const listPaymentsQuerySchema = z
  .object({
    branchId: z.uuid().optional(),
    memberId: z.uuid().optional(),
    subscriptionId: z.uuid().optional(),
    ptCreditId: z.uuid().optional(),
    kind: paymentKindSchema.optional(),
    method: paymentMethodSchema.optional(),
    from: calendarDate.optional().openapi({ description: 'First payment date (inclusive).' }),
    to: calendarDate.optional().openapi({ description: 'Last payment date (inclusive).' }),
    status: z.enum(['LIVE', 'VOIDED', 'ALL']).default('LIVE'),
    ...paginationQuery,
  })
  .strict()
  .superRefine((query, ctx) => {
    if (!query.from || !query.to) return;
    if (query.from > query.to) {
      ctx.addIssue({ code: 'custom', path: ['to'], message: 'must not be before from' });
    } else if (daysBetween(query.from, query.to) >= MAX_LIST_RANGE_DAYS) {
      ctx.addIssue({
        code: 'custom',
        path: ['to'],
        message: `range must be at most ${MAX_LIST_RANGE_DAYS} days`,
      });
    }
  });

export const listDuesQuerySchema = z
  .object({
    branchId: z.uuid().optional(),
    memberId: z.uuid().optional(),
    ...paginationQuery,
  })
  .strict();

export const listMyPaymentsQuerySchema = z
  .object({
    memberId: z
      .uuid()
      .optional()
      .openapi({ description: 'One of my memberships (member ids from /users/me/memberships).' }),
    ...paginationQuery,
  })
  .strict();

export const myPaymentParamsSchema = z.object({ paymentId: z.uuid() });

export type CollectPaymentBody = z.infer<typeof collectPaymentBodySchema>;
export type RefundBody = z.infer<typeof refundBodySchema>;
export type VoidPaymentBody = z.infer<typeof voidPaymentBodySchema>;
export type ListPaymentsQuery = z.infer<typeof listPaymentsQuerySchema>;
export type ListDuesQuery = z.infer<typeof listDuesQuerySchema>;
export type ListMyPaymentsQuery = z.infer<typeof listMyPaymentsQuerySchema>;
