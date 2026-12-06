import { type RequestHandler, Router } from 'express';
import { authenticate } from '../../middlewares/authenticate.js';
import { requireGymPermission } from '../../middlewares/requireGymPermission.js';
import { validate } from '../../middlewares/validate.js';
import * as controller from './leads.controller.js';
import {
  convertLeadBodySchema,
  leadParamsSchema,
  listLeadsQuerySchema,
  listMyEnquiriesQuerySchema,
  myLeadParamsSchema,
  updateLeadBodySchema,
} from './leads.validation.js';

// Personal data (names, phone numbers): never kept by browsers or proxies.
const noStore: RequestHandler = (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
};

/** Mounted at /gyms/:gymId/leads (behind authenticate): the desk's leads inbox. */
export const leadsRouter = Router({ mergeParams: true });

leadsRouter.use(noStore);
leadsRouter.get(
  '/',
  requireGymPermission('leads:read'),
  validate({ query: listLeadsQuerySchema }),
  controller.listLeads,
);
leadsRouter.get(
  '/:leadId',
  requireGymPermission('leads:read'),
  validate({ params: leadParamsSchema }),
  controller.getLead,
);
leadsRouter.patch(
  '/:leadId',
  requireGymPermission('leads:manage'),
  validate({ params: leadParamsSchema, body: updateLeadBodySchema }),
  controller.updateLead,
);
leadsRouter.post(
  '/:leadId/convert',
  requireGymPermission('leads:manage'),
  validate({ params: leadParamsSchema, body: convertLeadBodySchema }),
  controller.convertLead,
);

/** Mounted at /users/me/enquiries: the enquiries the signed-in user sent. */
export const myEnquiriesRouter = Router();

myEnquiriesRouter.use(authenticate, noStore);
myEnquiriesRouter.get(
  '/',
  validate({ query: listMyEnquiriesQuerySchema }),
  controller.listMyEnquiries,
);
myEnquiriesRouter.post(
  '/:leadId/withdraw',
  validate({ params: myLeadParamsSchema }),
  controller.withdrawEnquiry,
);
