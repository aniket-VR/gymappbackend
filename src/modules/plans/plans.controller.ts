import type { Request, RequestHandler } from 'express';
import { getTenant } from '../../middlewares/requireGymPermission.js';
import * as plansService from './plans.service.js';
import type { CreatePlanBody, ListPlansQuery, UpdatePlanBody } from './plans.validation.js';

// `planId` has been validated as a UUID by the route's params schema.
const planIdOf = (req: Request) => req.params['planId'] as string;

export const listPlans: RequestHandler = async (req, res) => {
  const query = req.query as unknown as ListPlansQuery;
  res.json(await plansService.listPlans(getTenant(req), query));
};

export const getPlan: RequestHandler = async (req, res) => {
  res.json({ data: await plansService.getPlan(getTenant(req), planIdOf(req)) });
};

export const createPlan: RequestHandler = async (req, res) => {
  const data = await plansService.createPlan(getTenant(req), req.body as CreatePlanBody);
  res.status(201).json({ data });
};

export const updatePlan: RequestHandler = async (req, res) => {
  const data = await plansService.updatePlan(
    getTenant(req),
    planIdOf(req),
    req.body as UpdatePlanBody,
  );
  res.json({ data });
};
