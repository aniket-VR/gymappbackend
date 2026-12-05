import type { RequestHandler } from 'express';
import { getAuth } from '../../middlewares/authenticate.js';
import * as myMembershipsService from './my-memberships.service.js';

export const listMyMemberships: RequestHandler = async (req, res) => {
  res.json({ data: await myMembershipsService.listMyMemberships(getAuth(req).userId) });
};

export const unlinkMyMembership: RequestHandler = async (req, res) => {
  // `memberId` has been validated as a UUID by the route's params schema.
  await myMembershipsService.unlinkMyMembership(
    getAuth(req).userId,
    req.params['memberId'] as string,
  );
  res.status(204).end();
};
