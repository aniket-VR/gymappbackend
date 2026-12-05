import type { Request, RequestHandler } from 'express';
import { getTenant } from '../../middlewares/requireGymPermission.js';
import * as service from './payments.service.js';
import type {
  CollectPaymentBody,
  ListDuesQuery,
  ListPaymentsQuery,
  RefundBody,
  VoidPaymentBody,
} from './payments.validation.js';

// Path ids have been validated as UUIDs by the routes' params schemas.
const param = (req: Request, name: string) => req.params[name] as string;

export const collectPayment: RequestHandler = async (req, res) => {
  const data = await service.collectPayment(getTenant(req), req.body as CollectPaymentBody);
  res.status(201).json({ data });
};

export const refund: RequestHandler = async (req, res) => {
  const data = await service.refund(getTenant(req), req.body as RefundBody);
  res.status(201).json({ data });
};

export const listPayments: RequestHandler = async (req, res) => {
  res.json(await service.listPayments(getTenant(req), req.query as unknown as ListPaymentsQuery));
};

export const getPayment: RequestHandler = async (req, res) => {
  res.json({ data: await service.getPayment(getTenant(req), param(req, 'paymentId')) });
};

export const getReceipt: RequestHandler = async (req, res) => {
  res.json({ data: await service.getReceipt(getTenant(req), param(req, 'paymentId')) });
};

export const voidPayment: RequestHandler = async (req, res) => {
  const data = await service.voidPayment(
    getTenant(req),
    param(req, 'paymentId'),
    req.body as VoidPaymentBody,
  );
  res.json({ data });
};

export const listDues: RequestHandler = async (req, res) => {
  res.json(await service.listDues(getTenant(req), req.query as unknown as ListDuesQuery));
};
