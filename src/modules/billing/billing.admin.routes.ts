import { Router } from 'express';
import { validate } from '../../middlewares/validate.js';
import * as controller from './billing.controller.js';
import {
  adminGymParamsSchema,
  adminInvoiceParamsSchema,
  adminInvoicesQuerySchema,
  adminPlanParamsSchema,
  adminRequestParamsSchema,
  adminRequestsQuerySchema,
  createPlatformPlanBodySchema,
  declineRequestBodySchema,
  issueInvoiceBodySchema,
  recordInvoicePaymentBodySchema,
  updateGymBillingBodySchema,
  updatePlatformPlanBodySchema,
  voidInvoiceBodySchema,
} from './billing.validation.js';

/**
 * Platform billing administration, mounted inside the admin router (/api/v1/admin), which
 * already requires authenticate + SUPER_ADMIN.
 */
export const adminBillingRouter = Router();

adminBillingRouter.use((_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

adminBillingRouter.get('/platform-plans', controller.adminListPlans);
adminBillingRouter.post(
  '/platform-plans',
  validate({ body: createPlatformPlanBodySchema }),
  controller.adminCreatePlan,
);
adminBillingRouter.patch(
  '/platform-plans/:planId',
  validate({ params: adminPlanParamsSchema, body: updatePlatformPlanBodySchema }),
  controller.adminUpdatePlan,
);

adminBillingRouter.get(
  '/gyms/:gymId/billing',
  validate({ params: adminGymParamsSchema }),
  controller.adminGetGymBilling,
);
adminBillingRouter.patch(
  '/gyms/:gymId/billing',
  validate({ params: adminGymParamsSchema, body: updateGymBillingBodySchema }),
  controller.adminUpdateGymBilling,
);
adminBillingRouter.post(
  '/gyms/:gymId/platform-invoices',
  validate({ params: adminGymParamsSchema, body: issueInvoiceBodySchema }),
  controller.adminIssueInvoice,
);

adminBillingRouter.get(
  '/platform-invoices',
  validate({ query: adminInvoicesQuerySchema }),
  controller.adminListInvoices,
);
adminBillingRouter.get(
  '/platform-invoices/:invoiceId',
  validate({ params: adminInvoiceParamsSchema }),
  controller.adminGetInvoice,
);
adminBillingRouter.post(
  '/platform-invoices/:invoiceId/payment',
  validate({ params: adminInvoiceParamsSchema, body: recordInvoicePaymentBodySchema }),
  controller.adminRecordPayment,
);
adminBillingRouter.post(
  '/platform-invoices/:invoiceId/void',
  validate({ params: adminInvoiceParamsSchema, body: voidInvoiceBodySchema }),
  controller.adminVoidInvoice,
);

adminBillingRouter.get(
  '/platform-plan-requests',
  validate({ query: adminRequestsQuerySchema }),
  controller.adminListRequests,
);
adminBillingRouter.post(
  '/platform-plan-requests/:requestId/decline',
  validate({ params: adminRequestParamsSchema, body: declineRequestBodySchema }),
  controller.adminDeclineRequest,
);
