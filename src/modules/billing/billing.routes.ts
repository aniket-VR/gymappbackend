import { Router } from 'express';
import { requireGymPermission } from '../../middlewares/requireGymPermission.js';
import { validate } from '../../middlewares/validate.js';
import * as controller from './billing.controller.js';
import {
  gymInvoicesQuerySchema,
  gymRequestsQuerySchema,
  invoiceParamsSchema,
  planRequestBodySchema,
  requestParamsSchema,
} from './billing.validation.js';

/**
 * Mounted at /gyms/:gymId/billing: the gym's GymConnect subscription. Status and limits for all
 * staff (gym:read, so every app can show a lapsed-subscription banner); invoices and tiers for
 * billing:read; tier-change requests for owners (billing:manage), also while read-only.
 */
export const billingRouter = Router({ mergeParams: true });

// Invoices and billing details: never kept by browsers or proxies.
billingRouter.use((_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

billingRouter.get('/', requireGymPermission('gym:read'), controller.getStatus);
billingRouter.get('/plans', requireGymPermission('billing:read'), controller.listPlans);
billingRouter.get(
  '/invoices',
  requireGymPermission('billing:read'),
  validate({ query: gymInvoicesQuerySchema }),
  controller.listInvoices,
);
billingRouter.get(
  '/invoices/:invoiceId',
  requireGymPermission('billing:read'),
  validate({ params: invoiceParamsSchema }),
  controller.getInvoice,
);
billingRouter.get(
  '/plan-requests',
  requireGymPermission('billing:read'),
  validate({ query: gymRequestsQuerySchema }),
  controller.listRequests,
);
billingRouter.post(
  '/plan-requests',
  requireGymPermission('billing:manage', { allowWhenReadOnly: true }),
  validate({ body: planRequestBodySchema }),
  controller.createRequest,
);
billingRouter.post(
  '/plan-requests/:requestId/cancel',
  requireGymPermission('billing:manage', { allowWhenReadOnly: true }),
  validate({ params: requestParamsSchema }),
  controller.cancelRequest,
);
