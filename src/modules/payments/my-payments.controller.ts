import type { RequestHandler } from 'express';
import { getAuth } from '../../middlewares/authenticate.js';
import type { ListMyPaymentsQuery } from './payments.validation.js';
import * as service from './my-payments.service.js';

export const listMyPayments: RequestHandler = async (req, res) => {
  res.json(
    await service.listMyPayments(getAuth(req).userId, req.query as unknown as ListMyPaymentsQuery),
  );
};

export const getMyReceipt: RequestHandler = async (req, res) => {
  // `paymentId` has been validated as a UUID by the route's params schema.
  const data = await service.getMyReceipt(getAuth(req).userId, req.params['paymentId'] as string);
  res.json({ data });
};
