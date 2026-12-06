import { Router } from 'express';
import {
  requireGymPermission,
  requirePlanFeature,
} from '../../middlewares/requireGymPermission.js';
import { validate } from '../../middlewares/validate.js';
import * as controller from './attendance.controller.js';
import {
  checkInBodySchema,
  checkInParamsSchema,
  codeQuerySchema,
  eligibilityQuerySchema,
  listCheckInsQuerySchema,
  voidCheckInBodySchema,
} from './attendance.validation.js';

/** Mounted at /gyms/:gymId/check-ins (behind authenticate). */
export const attendanceRouter = Router({ mergeParams: true });

attendanceRouter.get(
  '/',
  requireGymPermission('attendance:read'),
  validate({ query: listCheckInsQuerySchema }),
  controller.listCheckIns,
);
// Overrides are checked in the service (attendance:manage).
attendanceRouter.post(
  '/',
  requireGymPermission('attendance:write'),
  validate({ body: checkInBodySchema }),
  controller.checkIn,
);
// Fixed paths before /:checkInId.
attendanceRouter.get(
  '/eligibility',
  requireGymPermission('attendance:write'),
  validate({ query: eligibilityQuerySchema }),
  controller.getEligibility,
);
// QR self check-in is a platform tier feature.
attendanceRouter.get(
  '/code',
  requireGymPermission('attendance:write'),
  requirePlanFeature('SELF_CHECK_IN'),
  validate({ query: codeQuerySchema }),
  controller.issueCheckInCode,
);
attendanceRouter.get(
  '/:checkInId',
  requireGymPermission('attendance:read'),
  validate({ params: checkInParamsSchema }),
  controller.getCheckIn,
);
attendanceRouter.post(
  '/:checkInId/void',
  requireGymPermission('attendance:manage'),
  validate({ params: checkInParamsSchema, body: voidCheckInBodySchema }),
  controller.voidCheckIn,
);
