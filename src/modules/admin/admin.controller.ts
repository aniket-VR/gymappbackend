import type { RequestHandler } from 'express';
import { getAuth } from '../../middlewares/authenticate.js';
import * as adminService from './admin.service.js';
import type { GymStatusBody, ListGymsQuery } from './admin.validation.js';

export const listGyms: RequestHandler = async (req, res) => {
  res.json(await adminService.listGyms(req.query as unknown as ListGymsQuery));
};

export const setGymStatus: RequestHandler = async (req, res) => {
  const data = await adminService.setGymStatus(
    getAuth(req).userId,
    req.params['gymId'] as string,
    req.body as GymStatusBody,
  );
  res.json({ data });
};
