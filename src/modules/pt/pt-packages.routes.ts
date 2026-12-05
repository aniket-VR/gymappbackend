import { Router } from 'express';
import { requireGymPermission } from '../../middlewares/requireGymPermission.js';
import { validate } from '../../middlewares/validate.js';
import * as controller from './pt-packages.controller.js';
import {
  createPtPackageBodySchema,
  listPtPackagesQuerySchema,
  ptPackageParamsSchema,
  updatePtPackageBodySchema,
} from './pt-packages.validation.js';

/**
 * Mounted at /gyms/:gymId/pt-packages (behind authenticate): the PT catalog. Products share the
 * plans permissions. No DELETE: archive with PATCH { "status": "ARCHIVED" }.
 */
export const ptPackagesRouter = Router({ mergeParams: true });

ptPackagesRouter.get(
  '/',
  requireGymPermission('plans:read'),
  validate({ query: listPtPackagesQuerySchema }),
  controller.listPtPackages,
);
ptPackagesRouter.post(
  '/',
  requireGymPermission('plans:manage'),
  validate({ body: createPtPackageBodySchema }),
  controller.createPtPackage,
);
ptPackagesRouter.get(
  '/:packageId',
  requireGymPermission('plans:read'),
  validate({ params: ptPackageParamsSchema }),
  controller.getPtPackage,
);
ptPackagesRouter.patch(
  '/:packageId',
  requireGymPermission('plans:manage'),
  validate({ params: ptPackageParamsSchema, body: updatePtPackageBodySchema }),
  controller.updatePtPackage,
);
