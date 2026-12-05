import { Router } from 'express';
import { requireGymPermission } from '../../middlewares/requireGymPermission.js';
import { validate } from '../../middlewares/validate.js';
import * as controller from './my-clients.controller.js';
import { clientParamsSchema, listClientsQuerySchema } from './my-clients.types.js';

/**
 * Mounted at /gyms/:gymId/my-clients (behind authenticate). Any staff role (trainers:read); the
 * results only ever contain the caller's own clients, so non-trainers simply see none.
 */
export const myClientsRouter = Router({ mergeParams: true });

myClientsRouter.get(
  '/',
  requireGymPermission('trainers:read'),
  validate({ query: listClientsQuerySchema }),
  controller.listMyClients,
);
myClientsRouter.get(
  '/:memberId',
  requireGymPermission('trainers:read'),
  validate({ params: clientParamsSchema }),
  controller.getMyClient,
);
