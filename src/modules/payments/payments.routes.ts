import { Router } from 'express';
import { requireGymPermission } from '../../middlewares/requireGymPermission.js';
import { validate } from '../../middlewares/validate.js';
import * as controller from './payments.controller.js';
import {
  collectPaymentBodySchema,
  listDuesQuerySchema,
  listPaymentsQuerySchema,
  paymentParamsSchema,
  refundBodySchema,
  voidPaymentBodySchema,
} from './payments.validation.js';

/** Mounted at /gyms/:gymId/payments (behind authenticate). */
export const paymentsRouter = Router({ mergeParams: true });

paymentsRouter.get(
  '/',
  requireGymPermission('payments:read'),
  validate({ query: listPaymentsQuerySchema }),
  controller.listPayments,
);
paymentsRouter.post(
  '/',
  requireGymPermission('payments:collect'),
  validate({ body: collectPaymentBodySchema }),
  controller.collectPayment,
);
// Fixed path before /:paymentId.
paymentsRouter.post(
  '/refunds',
  requireGymPermission('payments:manage'),
  validate({ body: refundBodySchema }),
  controller.refund,
);
paymentsRouter.get(
  '/:paymentId',
  requireGymPermission('payments:read'),
  validate({ params: paymentParamsSchema }),
  controller.getPayment,
);
paymentsRouter.get(
  '/:paymentId/receipt',
  requireGymPermission('payments:read'),
  validate({ params: paymentParamsSchema }),
  controller.getReceipt,
);
paymentsRouter.post(
  '/:paymentId/void',
  requireGymPermission('payments:manage'),
  validate({ params: paymentParamsSchema, body: voidPaymentBodySchema }),
  controller.voidPayment,
);

/** Mounted at /gyms/:gymId/dues. */
export const duesRouter = Router({ mergeParams: true });

duesRouter.get(
  '/',
  requireGymPermission('payments:read'),
  validate({ query: listDuesQuerySchema }),
  controller.listDues,
);
