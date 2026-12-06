import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate.js';
import { requirePlatformRole } from '../../middlewares/requirePlatformRole.js';
import { validate } from '../../middlewares/validate.js';
import { adminBillingRouter } from '../billing/billing.admin.routes.js';
import * as adminController from './admin.controller.js';
import { gymParamsSchema, gymStatusBodySchema, listGymsQuerySchema } from './admin.validation.js';

/** Platform-administrator endpoints (/api/v1/admin). Gym staff roles grant nothing here. */
export const adminRouter = Router();

adminRouter.use(authenticate, requirePlatformRole('SUPER_ADMIN'));

adminRouter.get('/gyms', validate({ query: listGymsQuerySchema }), adminController.listGyms);
adminRouter.patch(
  '/gyms/:gymId/status',
  validate({ params: gymParamsSchema, body: gymStatusBodySchema }),
  adminController.setGymStatus,
);
// Platform subscriptions (Phase 12): tiers, gyms' trials, invoices, payments, requests.
adminRouter.use(adminBillingRouter);
