import type { RequestHandler } from 'express';
import { getAuth } from '../../middlewares/authenticate.js';
import { getTenant } from '../../middlewares/requireGymPermission.js';
import * as gymsService from './gyms.service.js';
import type { CreateGymBody, UpdateGymBody } from './gyms.validation.js';

export const createGym: RequestHandler = async (req, res) => {
  const data = await gymsService.createGym(getAuth(req), req.body as CreateGymBody);
  res.status(201).json({ data });
};

export const listMyGyms: RequestHandler = async (req, res) => {
  res.json({ data: await gymsService.listMyGyms(getAuth(req).userId) });
};

export const getGym: RequestHandler = async (req, res) => {
  res.json({ data: await gymsService.getGym(getTenant(req)) });
};

export const updateGym: RequestHandler = async (req, res) => {
  res.json({ data: await gymsService.updateGym(getTenant(req), req.body as UpdateGymBody) });
};
