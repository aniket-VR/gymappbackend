import { Router } from 'express';
import { requireGymPermission } from '../../middlewares/requireGymPermission.js';
import { validate } from '../../middlewares/validate.js';
import * as profilesController from './staff-profiles.controller.js';
import { updateStaffProfileBodySchema } from './staff-profiles.validation.js';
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
// Allowed on a read-only gym too: a dismissed employee must always be lockable out.
staffRouter.delete(
  '/:staffId',
  requireGymPermission('staff:manage', { allowWhenReadOnly: true }),
  validate({ params: staffParamsSchema }),
  staffController.revokeStaff,
);

// Employment profile. Reading your own needs only gym membership; the service enforces
// staff:hr for anyone else's. Writing always needs staff:hr.
staffRouter.get(
  '/:staffId/profile',
  requireGymPermission('gym:read'),
  validate({ params: staffParamsSchema }),
  profilesController.getStaffProfile,
);
staffRouter.patch(
  '/:staffId/profile',
  requireGymPermission('staff:hr'),
  validate({ params: staffParamsSchema, body: updateStaffProfileBodySchema }),
  profilesController.updateStaffProfile,
);
