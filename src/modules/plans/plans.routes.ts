import { Router } from 'express';
import { requireGymPermission } from '../../middlewares/requireGymPermission.js';
import { validate } from '../../middlewares/validate.js';
import * as plansController from './plans.controller.js';
import {
  createPlanBodySchema,
  listPlansQuerySchema,
  planParamsSchema,
  updatePlanBodySchema,
} from './plans.validation.js';

/**
 * Mounted at /gyms/:gymId/plans (behind authenticate). There is no DELETE: plans are archived
 * with PATCH { "status": "ARCHIVED" } so memberships sold on them keep their history.
 */
export const plansRouter = Router({ mergeParams: true });

plansRouter.get(
  '/',
  requireGymPermission('plans:read'),
  validate({ query: listPlansQuerySchema }),
  plansController.listPlans,
);
plansRouter.post(
  '/',
  requireGymPermission('plans:manage'),
  validate({ body: createPlanBodySchema }),
  plansController.createPlan,
);
plansRouter.get(
  '/:planId',
  requireGymPermission('plans:read'),
  validate({ params: planParamsSchema }),
  plansController.getPlan,
);
plansRouter.patch(
  '/:planId',
  requireGymPermission('plans:manage'),
  validate({ params: planParamsSchema, body: updatePlanBodySchema }),
  plansController.updatePlan,
);
