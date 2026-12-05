import type { Request, RequestHandler } from 'express';
import { getTenant } from '../../middlewares/requireGymPermission.js';
import * as profilesService from './staff-profiles.service.js';
import type { UpdateStaffProfileBody } from './staff-profiles.validation.js';

// `staffId` has been validated as a UUID by the route's params schema.
const staffIdOf = (req: Request) => req.params['staffId'] as string;

export const getStaffProfile: RequestHandler = async (req, res) => {
  res.json({ data: await profilesService.getStaffProfile(getTenant(req), staffIdOf(req)) });
};

export const updateStaffProfile: RequestHandler = async (req, res) => {
  const data = await profilesService.updateStaffProfile(
    getTenant(req),
    staffIdOf(req),
    req.body as UpdateStaffProfileBody,
  );
  res.json({ data });
};
