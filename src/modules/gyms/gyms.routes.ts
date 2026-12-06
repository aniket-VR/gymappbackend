import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate.js';
import { requireGymPermission } from '../../middlewares/requireGymPermission.js';
import { validate } from '../../middlewares/validate.js';
import { attendanceRouter } from '../attendance/attendance.routes.js';
import { billingRouter } from '../billing/billing.routes.js';
import { listingRouter } from '../discovery/discovery.routes.js';
import { expenseCategoriesRouter, expensesRouter } from '../expenses/expenses.routes.js';
import { leadsRouter } from '../leads/leads.routes.js';
import { membersRouter } from '../members/members.routes.js';
import {
  gymNotificationsRouter,
  notificationSettingsRouter,
} from '../notifications/notifications.routes.js';
import { duesRouter, paymentsRouter } from '../payments/payments.routes.js';
import {
  myPayRouter,
  payrollRouter,
  ptCommissionRouter,
  staffPayRouter,
} from '../payroll/payroll.routes.js';
import { plansRouter } from '../plans/plans.routes.js';
import { reportsRouter } from '../reports/reports.routes.js';
import { myClientsRouter } from '../pt/my-clients.routes.js';
import { ptCreditsRouter } from '../pt/pt-credits.routes.js';
import { ptPackagesRouter } from '../pt/pt-packages.routes.js';
import { staffRouter } from '../staff/staff.routes.js';
import { subscriptionsRouter } from '../subscriptions/subscriptions.routes.js';
import { trainerProfileRouter, trainersRouter } from '../trainers/trainers.routes.js';
import { branchesRouter } from './branches.routes.js';
import * as gymsController from './gyms.controller.js';
import { createGymBodySchema, updateGymBodySchema } from './gyms.validation.js';

export const gymsRouter = Router();

gymsRouter.use(authenticate);

// Not gym-scoped: any signed-in user.
gymsRouter.post('/', validate({ body: createGymBodySchema }), gymsController.createGym);
gymsRouter.get('/mine', gymsController.listMyGyms);

// Gym-scoped: every route below names the permission it needs.
gymsRouter.get('/:gymId', requireGymPermission('gym:read'), gymsController.getGym);
// Allowed on a read-only gym too: the legal name and GSTIN go on the platform's invoices.
gymsRouter.patch(
  '/:gymId',
  requireGymPermission('gym:update', { allowWhenReadOnly: true }),
  validate({ body: updateGymBodySchema }),
  gymsController.updateGym,
);
// Before the branches router, which would otherwise not match the deeper path.
gymsRouter.use('/:gymId/branches/:branchId/listing', listingRouter);
gymsRouter.use('/:gymId/branches', branchesRouter);
gymsRouter.use('/:gymId/staff/:staffId/trainer-profile', trainerProfileRouter);
gymsRouter.use('/:gymId/staff/:staffId/pay', staffPayRouter);
gymsRouter.use('/:gymId/staff', staffRouter);
gymsRouter.use('/:gymId/trainers', trainersRouter);
gymsRouter.use('/:gymId/plans', plansRouter);
gymsRouter.use('/:gymId/members', membersRouter);
gymsRouter.use('/:gymId/subscriptions', subscriptionsRouter);
gymsRouter.use('/:gymId/pt-packages', ptPackagesRouter);
gymsRouter.use('/:gymId/pt-credits', ptCreditsRouter);
gymsRouter.use('/:gymId/my-clients', myClientsRouter);
gymsRouter.use('/:gymId/check-ins', attendanceRouter);
gymsRouter.use('/:gymId/payments', paymentsRouter);
gymsRouter.use('/:gymId/dues', duesRouter);
gymsRouter.use('/:gymId/expense-categories', expenseCategoriesRouter);
gymsRouter.use('/:gymId/expenses', expensesRouter);
gymsRouter.use('/:gymId/payroll', payrollRouter);
gymsRouter.use('/:gymId/pt-commission', ptCommissionRouter);
gymsRouter.use('/:gymId/my-pay', myPayRouter);
gymsRouter.use('/:gymId/notification-settings', notificationSettingsRouter);
gymsRouter.use('/:gymId/notifications', gymNotificationsRouter);
gymsRouter.use('/:gymId/reports', reportsRouter);
gymsRouter.use('/:gymId/billing', billingRouter);
gymsRouter.use('/:gymId/leads', leadsRouter);
