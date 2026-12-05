import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate.js';
import { validate } from '../../middlewares/validate.js';
import * as controller from './my-payments.controller.js';
import { listMyPaymentsQuerySchema, myPaymentParamsSchema } from './payments.validation.js';

/** Mounted at /users/me/payments: the member app. Any signed-in user; no gym role needed. */
export const myPaymentsRouter = Router();

myPaymentsRouter.use(authenticate);
myPaymentsRouter.get(
  '/',
  validate({ query: listMyPaymentsQuerySchema }),
  controller.listMyPayments,
);
myPaymentsRouter.get(
  '/:paymentId/receipt',
  validate({ params: myPaymentParamsSchema }),
  controller.getMyReceipt,
);
