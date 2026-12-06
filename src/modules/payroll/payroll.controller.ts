import type { Request, RequestHandler } from 'express';
import { getTenant } from '../../middlewares/requireGymPermission.js';
import * as service from './payroll.service.js';
import type { MonthQuery, PayoutBody, UpdatePayBody } from './payroll.validation.js';

// Path ids have been validated as UUIDs by the routes' params schemas.
const param = (req: Request, name: string) => req.params[name] as string;
const month = (req: Request) => (req.query as unknown as MonthQuery).month;

export const getStaffPay: RequestHandler = async (req, res) => {
  res.json({ data: await service.getStaffPay(getTenant(req), param(req, 'staffId')) });
};

export const updateStaffPay: RequestHandler = async (req, res) => {
  const data = await service.updateStaffPay(
    getTenant(req),
    param(req, 'staffId'),
    req.body as UpdatePayBody,
  );
  res.json({ data });
};

export const getPayroll: RequestHandler = async (req, res) => {
  res.json(await service.getPayroll(getTenant(req), month(req)));
};

export const getCommissionStatement: RequestHandler = async (req, res) => {
  res.json(await service.getCommissionStatement(getTenant(req), month(req)));
};

export const recordSalaryPayout: RequestHandler = async (req, res) => {
  const data = await service.recordSalaryPayout(getTenant(req), req.body as PayoutBody);
  res.status(201).json({ data });
};

export const recordCommissionPayout: RequestHandler = async (req, res) => {
  const data = await service.recordCommissionPayout(getTenant(req), req.body as PayoutBody);
  res.status(201).json({ data });
};

export const getMyPay: RequestHandler = async (req, res) => {
  res.json({ data: await service.getMyPay(getTenant(req), month(req)) });
};
