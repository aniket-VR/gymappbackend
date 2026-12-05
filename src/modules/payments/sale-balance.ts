import { z } from '../../utils/zod.js';
import { amountDue, PAYMENT_STATUSES, paymentStatus, type SaleMoney } from './payments.rules.js';

// Shared by every sale's response (subscriptions, PT credits), so they show money the same way.

export const paymentStatusSchema = z.enum(PAYMENT_STATUSES).openapi('PaymentStatus', {
  description: 'CANCELLED: nothing is due; what was paid may be refunded.',
});

export const saleBalanceFields = {
  amountPaidPaise: z.number().int().openapi({ description: 'Payments minus refunds.' }),
  amountDuePaise: z.number().int().openapi({ description: 'Still to pay (0 once cancelled).' }),
  paymentStatus: paymentStatusSchema,
};

export function saleBalance(sale: SaleMoney): {
  amountPaidPaise: number;
  amountDuePaise: number;
  paymentStatus: z.infer<typeof paymentStatusSchema>;
} {
  return {
    amountPaidPaise: sale.amountPaidPaise,
    amountDuePaise: amountDue(sale),
    paymentStatus: paymentStatus(sale),
  };
}
