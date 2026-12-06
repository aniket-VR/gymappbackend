import { Router } from 'express';
import { requireGymPermission } from '../../middlewares/requireGymPermission.js';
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
