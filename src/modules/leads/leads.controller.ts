import type { Request, RequestHandler } from 'express';
import { getAuth } from '../../middlewares/authenticate.js';
import { getTenant } from '../../middlewares/requireGymPermission.js';
import * as service from './leads.service.js';
import type {
  ConvertLeadBody,
  ListLeadsQuery,
  ListMyEnquiriesQuery,
  UpdateLeadBody,
} from './leads.validation.js';

const queryOf = <T>(req: Request) => req.query as unknown as T;
const param = (req: Request, name: string) => req.params[name] as string;

export const listLeads: RequestHandler = async (req, res) => {
  res.json(await service.listLeads(getTenant(req), queryOf<ListLeadsQuery>(req)));
};

export const getLead: RequestHandler = async (req, res) => {
  res.json({ data: await service.getLead(getTenant(req), param(req, 'leadId')) });
};

export const updateLead: RequestHandler = async (req, res) => {
  const data = await service.updateLead(
    getTenant(req),
    param(req, 'leadId'),
    req.body as UpdateLeadBody,
  );
  res.json({ data });
};

export const convertLead: RequestHandler = async (req, res) => {
  const data = await service.convertLead(
    getTenant(req),
    param(req, 'leadId'),
    req.body as ConvertLeadBody,
  );
  res.json({ data });
};

export const listMyEnquiries: RequestHandler = async (req, res) => {
  res.json(await service.listMyEnquiries(getAuth(req).userId, queryOf<ListMyEnquiriesQuery>(req)));
};

export const withdrawEnquiry: RequestHandler = async (req, res) => {
  res.json({ data: await service.withdrawEnquiry(getAuth(req).userId, param(req, 'leadId')) });
};
