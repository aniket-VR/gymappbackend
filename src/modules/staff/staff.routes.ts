import { Router } from 'express';
import { requireGymPermission } from '../../middlewares/requireGymPermission.js';
import { validate } from '../../middlewares/validate.js';
import * as staffController from './staff.controller.js';
import {
  addStaffBodySchema,
  listStaffQuerySchema,
  staffParamsSchema,
  updateStaffBodySchema,
} from './staff.validation.js';

/** Mounted at /gyms/:gymId/staff (behind authenticate). */
export const staffRouter = Router({ mergeParams: true });

staffRouter.get(
  '/',
  requireGymPermission('staff:read'),
  validate({ query: listStaffQuerySchema }),
  staffController.listStaff,
);
staffRouter.post(
  '/',
  requireGymPermission('staff:manage'),
  validate({ body: addStaffBodySchema }),
  staffController.addStaff,
);
staffRouter.patch(
  '/:staffId',
  requireGymPermission('staff:manage'),
  validate({ params: staffParamsSchema, body: updateStaffBodySchema }),
  staffController.updateStaff,
);
staffRouter.delete(
  '/:staffId',
  requireGymPermission('staff:manage'),
  validate({ params: staffParamsSchema }),
  staffController.revokeStaff,
);
