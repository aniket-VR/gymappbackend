import type { RequestHandler } from 'express';
import { getAuth } from '../../middlewares/authenticate.js';
import type { ListMyCheckInsQuery, SelfCheckInBody } from './attendance.validation.js';
import * as service from './my-check-ins.service.js';

export const selfCheckIn: RequestHandler = async (req, res) => {
  const data = await service.selfCheckIn(getAuth(req).userId, req.body as SelfCheckInBody);
  res.status(201).json({ data });
};

export const listMyCheckIns: RequestHandler = async (req, res) => {
  res.json(
    await service.listMyCheckIns(getAuth(req).userId, req.query as unknown as ListMyCheckInsQuery),
  );
};
