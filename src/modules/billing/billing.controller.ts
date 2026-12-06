import type { Request, RequestHandler } from 'express';
import { getAuth } from '../../middlewares/authenticate.js';
import { getEntitlement, getTenant } from '../../middlewares/requireGymPermission.js';
import * as admin from './billing.admin.service.js';
import * as service from './billing.service.js';
import type {
  AdminInvoicesQuery,
  AdminRequestsQuery,
  CreatePlatformPlanBody,
  DeclineRequestBody,
  GymInvoicesQuery,
  GymRequestsQuery,
  IssueInvoiceBody,
  PlanRequestBody,
  RecordInvoicePaymentBody,
  UpdateGymBillingBody,
  UpdatePlatformPlanBody,
  VoidInvoiceBody,
} from './billing.validation.js';

// Query and body objects have been parsed (defaults applied) by the routes' validate() middleware.
const queryOf = <T>(req: Request) => req.query as unknown as T;
const param = (req: Request, name: string) => req.params[name] as string;

// ----- Gym side (/gyms/:gymId/billing) ----------------------------------------------------------

export const getStatus: RequestHandler = async (req, res) => {
  res.json({ data: await service.getBillingStatus(getTenant(req), getEntitlement(req)) });
};

export const listPlans: RequestHandler = async (_req, res) => {
  res.json({ data: await service.listAvailablePlans() });
};

export const listInvoices: RequestHandler = async (req, res) => {
  res.json(await service.listInvoices(getTenant(req), queryOf<GymInvoicesQuery>(req)));
};

export const getInvoice: RequestHandler = async (req, res) => {
  res.json({ data: await service.getInvoice(getTenant(req), param(req, 'invoiceId')) });
};

export const listRequests: RequestHandler = async (req, res) => {
  res.json(await service.listRequests(getTenant(req), queryOf<GymRequestsQuery>(req)));
};

export const createRequest: RequestHandler = async (req, res) => {
  const data = await service.requestPlanChange(getTenant(req), req.body as PlanRequestBody);
  res.status(201).json({ data });
};

export const cancelRequest: RequestHandler = async (req, res) => {
  res.json({ data: await service.cancelRequest(getTenant(req), param(req, 'requestId')) });
};

// ----- Platform admin (/admin) ------------------------------------------------------------------

const adminId = (req: Request) => getAuth(req).userId;

export const adminListPlans: RequestHandler = async (_req, res) => {
  res.json({ data: await admin.listPlatformPlans() });
};

export const adminCreatePlan: RequestHandler = async (req, res) => {
  const data = await admin.createPlatformPlan(adminId(req), req.body as CreatePlatformPlanBody);
  res.status(201).json({ data });
};

export const adminUpdatePlan: RequestHandler = async (req, res) => {
  const data = await admin.updatePlatformPlan(
    adminId(req),
    param(req, 'planId'),
    req.body as UpdatePlatformPlanBody,
  );
  res.json({ data });
};

export const adminGetGymBilling: RequestHandler = async (req, res) => {
  res.json({ data: await admin.getGymBilling(param(req, 'gymId')) });
};

export const adminUpdateGymBilling: RequestHandler = async (req, res) => {
  const data = await admin.updateGymBilling(
    adminId(req),
    param(req, 'gymId'),
    req.body as UpdateGymBillingBody,
  );
  res.json({ data });
};

export const adminListInvoices: RequestHandler = async (req, res) => {
  res.json(await admin.listInvoices(queryOf<AdminInvoicesQuery>(req)));
};

export const adminGetInvoice: RequestHandler = async (req, res) => {
  res.json({ data: await admin.getInvoice(param(req, 'invoiceId')) });
};

export const adminIssueInvoice: RequestHandler = async (req, res) => {
  const data = await admin.issueInvoice(
    adminId(req),
    param(req, 'gymId'),
    req.body as IssueInvoiceBody,
  );
  res.status(201).json({ data });
};

export const adminRecordPayment: RequestHandler = async (req, res) => {
  const data = await admin.recordPayment(
    adminId(req),
    param(req, 'invoiceId'),
    req.body as RecordInvoicePaymentBody,
  );
  res.json({ data });
};

export const adminVoidInvoice: RequestHandler = async (req, res) => {
  const data = await admin.voidInvoice(
    adminId(req),
    param(req, 'invoiceId'),
    req.body as VoidInvoiceBody,
  );
  res.json({ data });
};

export const adminListRequests: RequestHandler = async (req, res) => {
  res.json(await admin.listRequests(queryOf<AdminRequestsQuery>(req)));
};

export const adminDeclineRequest: RequestHandler = async (req, res) => {
  const data = await admin.declineRequest(
    adminId(req),
    param(req, 'requestId'),
    req.body as DeclineRequestBody,
  );
  res.json({ data });
};
