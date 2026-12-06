import { Router } from 'express';
import { requireGymPermission } from '../../middlewares/requireGymPermission.js';
import { validate } from '../../middlewares/validate.js';
import * as controller from './payroll.controller.js';
import {
  monthQuerySchema,
  payoutBodySchema,
  staffPayParamsSchema,
  updatePayBodySchema,
} from './payroll.validation.js';

/** Mounted at /gyms/:gymId/staff/:staffId/pay (before /staff). */
export const staffPayRouter = Router({ mergeParams: true });

staffPayRouter.use(validate({ params: staffPayParamsSchema }));
// trainers:read (every staff role) at the route: anyone may see their own pay; the service
// requires payroll:manage for anyone else's.
staffPayRouter.get('/', requireGymPermission('trainers:read'), controller.getStaffPay);
staffPayRouter.put(
  '/',
  requireGymPermission('payroll:manage'),
  validate({ body: updatePayBodySchema }),
  controller.updateStaffPay,
);

/** Mounted at /gyms/:gymId/payroll. */
export const payrollRouter = Router({ mergeParams: true });

payrollRouter.get(
  '/',
  requireGymPermission('payroll:manage'),
  validate({ query: monthQuerySchema }),
  controller.getPayroll,
);
payrollRouter.post(
  '/salary-payouts',
  requireGymPermission('payroll:manage'),
  validate({ body: payoutBodySchema }),
  controller.recordSalaryPayout,
);
payrollRouter.post(
  '/commission-payouts',
  requireGymPermission('payroll:manage'),
  validate({ body: payoutBodySchema }),
  controller.recordCommissionPayout,
);

/** Mounted at /gyms/:gymId/pt-commission. */
export const ptCommissionRouter = Router({ mergeParams: true });

ptCommissionRouter.get(
  '/',
  requireGymPermission('payroll:manage'),
  validate({ query: monthQuerySchema }),
  controller.getCommissionStatement,
);

/** Mounted at /gyms/:gymId/my-pay. */
export const myPayRouter = Router({ mergeParams: true });

myPayRouter.get(
  '/',
  requireGymPermission('trainers:read'),
  validate({ query: monthQuerySchema }),
  controller.getMyPay,
);
