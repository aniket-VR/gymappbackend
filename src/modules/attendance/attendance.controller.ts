import type { Request, RequestHandler } from 'express';
import { getTenant } from '../../middlewares/requireGymPermission.js';
import * as service from './attendance.service.js';
import type {
  CheckInBody,
  CodeQuery,
  EligibilityQuery,
  ListCheckInsQuery,
  VoidCheckInBody,
} from './attendance.validation.js';

// Path ids have been validated as UUIDs by the routes' params schemas.
const param = (req: Request, name: string) => req.params[name] as string;

export const listCheckIns: RequestHandler = async (req, res) => {
  res.json(await service.listCheckIns(getTenant(req), req.query as unknown as ListCheckInsQuery));
};

export const checkIn: RequestHandler = async (req, res) => {
  const data = await service.checkIn(getTenant(req), req.body as CheckInBody);
  res.status(201).json({ data });
};

export const getEligibility: RequestHandler = async (req, res) => {
  const data = await service.getEligibility(
    getTenant(req),
    req.query as unknown as EligibilityQuery,
  );
  res.json({ data });
};

export const issueCheckInCode: RequestHandler = async (req, res) => {
  const data = await service.issueCheckInCode(getTenant(req), req.query as unknown as CodeQuery);
  // A code must never be served from a cache after it rotates.
  res.set('Cache-Control', 'no-store').json({ data });
};

export const getCheckIn: RequestHandler = async (req, res) => {
  res.json({ data: await service.getCheckIn(getTenant(req), param(req, 'checkInId')) });
};

export const voidCheckIn: RequestHandler = async (req, res) => {
  const data = await service.voidCheckIn(
    getTenant(req),
    param(req, 'checkInId'),
    req.body as VoidCheckInBody,
  );
  res.json({ data });
};
