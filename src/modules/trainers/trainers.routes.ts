import { Router } from 'express';
import { requireGymPermission } from '../../middlewares/requireGymPermission.js';
import { validate } from '../../middlewares/validate.js';
import { staffParamsSchema } from '../staff/staff.validation.js';
import * as trainersController from './trainers.controller.js';
import {
  createTrainerProfileBodySchema,
  listTrainersQuerySchema,
  updateTrainerProfileBodySchema,
} from './trainers.validation.js';

/** Mounted at /gyms/:gymId/trainers (behind authenticate). */
export const trainersRouter = Router({ mergeParams: true });

trainersRouter.get(
  '/',
  requireGymPermission('trainers:read'),
  validate({ query: listTrainersQuerySchema }),
  trainersController.listTrainers,
);

/** Mounted at /gyms/:gymId/staff/:staffId/trainer-profile (behind authenticate). */
export const trainerProfileRouter = Router({ mergeParams: true });

trainerProfileRouter.use(validate({ params: staffParamsSchema }));

trainerProfileRouter.get(
  '/',
  requireGymPermission('trainers:read'),
  trainersController.getTrainerProfile,
);
trainerProfileRouter.post(
  '/',
  requireGymPermission('trainers:manage'),
  validate({ body: createTrainerProfileBodySchema }),
  trainersController.createTrainerProfile,
);
// trainers:read at the route: a trainer may edit their own profile; the service enforces
// trainers:manage for anything else.
trainerProfileRouter.patch(
  '/',
  requireGymPermission('trainers:read'),
  validate({ body: updateTrainerProfileBodySchema }),
  trainersController.updateTrainerProfile,
);
trainerProfileRouter.delete(
  '/',
  requireGymPermission('trainers:manage'),
  trainersController.deleteTrainerProfile,
);
