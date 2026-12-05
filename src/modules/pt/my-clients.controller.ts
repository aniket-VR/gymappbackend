import type { RequestHandler } from 'express';
import { getTenant } from '../../middlewares/requireGymPermission.js';
import * as service from './my-clients.service.js';
import type { ListClientsQuery } from './my-clients.types.js';

export const listMyClients: RequestHandler = async (req, res) => {
  res.json(await service.listMyClients(getTenant(req), req.query as unknown as ListClientsQuery));
};

export const getMyClient: RequestHandler = async (req, res) => {
  // `memberId` has been validated as a UUID by the route's params schema.
  res.json({ data: await service.getMyClient(getTenant(req), req.params['memberId'] as string) });
};
