import { Router } from 'express';
import { getEntitlement, requireGymPermission } from '../../middlewares/requireGymPermission.js';
import { assertFeature } from '../billing/billing.entitlement.js';
import { validate } from '../../middlewares/validate.js';
import * as controller from './reports.controller.js';
import {
  dashboardQuerySchema,
  inactiveMembersQuerySchema,
  membershipsQuerySchema,
  periodReportQuerySchema,
  rangeReportQuerySchema,
} from './reports.validation.js';

/** Mounted at /gyms/:gymId/reports. Every report needs reports:read (OWNER, MANAGER). */
export const reportsRouter = Router({ mergeParams: true });

// Financial figures and member lists: never kept by browsers or proxies.
reportsRouter.use((_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
reportsRouter.use(requireGymPermission('reports:read'));
// Platform tier: the dashboard comes with every plan; the other reports, and CSV downloads, are
// tier features. (`format` is validated per route; only the exact value "csv" downloads.)
reportsRouter.use((req, _res, next) => {
  const entitlement = getEntitlement(req);
  if (req.path !== '/dashboard') assertFeature(entitlement, 'REPORTS');
  if (req.query['format'] === 'csv') assertFeature(entitlement, 'REPORT_EXPORT');
  next();
});

reportsRouter.get('/dashboard', validate({ query: dashboardQuerySchema }), controller.getDashboard);
reportsRouter.get(
  '/collections',
  validate({ query: periodReportQuerySchema }),
  controller.getCollections,
);
// The service also requires payroll:manage (salaries are part of it).
reportsRouter.get(
  '/profit-and-loss',
  validate({ query: periodReportQuerySchema }),
  controller.getProfitAndLoss,
);
reportsRouter.get('/gst', validate({ query: rangeReportQuerySchema }), controller.getGst);
reportsRouter.get(
  '/memberships',
  validate({ query: membershipsQuerySchema }),
  controller.getMemberships,
);
reportsRouter.get('/plans', validate({ query: rangeReportQuerySchema }), controller.getPlans);
reportsRouter.get(
  '/attendance',
  validate({ query: periodReportQuerySchema }),
  controller.getAttendance,
);
reportsRouter.get(
  '/inactive-members',
  validate({ query: inactiveMembersQuerySchema }),
  controller.getInactiveMembers,
);
reportsRouter.get('/trainers', validate({ query: rangeReportQuerySchema }), controller.getTrainers);
