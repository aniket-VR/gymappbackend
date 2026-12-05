import { Router } from 'express';
import { requireGymPermission } from '../../middlewares/requireGymPermission.js';
import { validate } from '../../middlewares/validate.js';
import * as branchesController from './branches.controller.js';
import {
  branchParamsSchema,
  createBranchBodySchema,
  listBranchesQuerySchema,
  updateBranchBodySchema,
} from './branches.validation.js';

/** Mounted at /gyms/:gymId/branches (behind authenticate). */
export const branchesRouter = Router({ mergeParams: true });

branchesRouter.get(
  '/',
  requireGymPermission('branches:read'),
  validate({ query: listBranchesQuerySchema }),
  branchesController.listBranches,
);
branchesRouter.post(
  '/',
  requireGymPermission('branches:write'),
  validate({ body: createBranchBodySchema }),
  branchesController.createBranch,
);
branchesRouter.get(
  '/:branchId',
  requireGymPermission('branches:read'),
  validate({ params: branchParamsSchema }),
  branchesController.getBranch,
);
branchesRouter.patch(
  '/:branchId',
  requireGymPermission('branches:write'),
  validate({ params: branchParamsSchema, body: updateBranchBodySchema }),
  branchesController.updateBranch,
);
