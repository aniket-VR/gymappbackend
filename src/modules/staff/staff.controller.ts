import type { Request, RequestHandler } from 'express';
import { getTenant } from '../../middlewares/requireGymPermission.js';
import * as staffService from './staff.service.js';
import type { AddStaffBody, ListStaffQuery, UpdateStaffBody } from './staff.validation.js';

// `staffId` has been validated as a UUID by the route's params schema.
const staffIdOf = (req: Request) => req.params['staffId'] as string;

export const listStaff: RequestHandler = async (req, res) => {
  const query = req.query as unknown as ListStaffQuery;
  res.json(await staffService.listStaff(getTenant(req), query));
};

export const addStaff: RequestHandler = async (req, res) => {
  const data = await staffService.addStaff(getTenant(req), req.body as AddStaffBody);
  res.status(201).json({ data });
};

export const updateStaff: RequestHandler = async (req, res) => {
  const data = await staffService.updateStaff(
    getTenant(req),
    staffIdOf(req),
    req.body as UpdateStaffBody,
  );
  res.json({ data });
};

export const revokeStaff: RequestHandler = async (req, res) => {
  await staffService.revokeStaff(getTenant(req), staffIdOf(req));
  res.status(204).end();
};
