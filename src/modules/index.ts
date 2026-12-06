import { Router } from 'express';
import { adminRouter } from './admin/admin.routes.js';
import { myCheckInsRouter } from './attendance/my-check-ins.routes.js';
import { authRouter } from './auth/auth.routes.js';
import { discoveryRouter } from './discovery/discovery.routes.js';
import { gymsRouter } from './gyms/gyms.routes.js';
import { healthRouter } from './health/health.routes.js';
import { myEnquiriesRouter } from './leads/leads.routes.js';
import { myMembershipsRouter } from './members/my-memberships.routes.js';
import { myPaymentsRouter } from './payments/my-payments.routes.js';
import { rolesRouter } from './roles/roles.routes.js';
import { usersRouter } from './users/users.routes.js';
import { myNotificationsRouter } from './notifications/notifications.routes.js';

/** All business-module routers, mounted under /api/v1 by app.ts. */
export const apiRouter = Router();

apiRouter.use('/health', healthRouter);
apiRouter.use('/auth', authRouter);
// Before /users so the member-app routes are matched first.
apiRouter.use('/users/me/memberships', myMembershipsRouter);
apiRouter.use('/users/me/check-ins', myCheckInsRouter);
apiRouter.use('/users/me/payments', myPaymentsRouter);
apiRouter.use('/users/me/notifications', myNotificationsRouter);
apiRouter.use('/users/me/enquiries', myEnquiriesRouter);
apiRouter.use('/users', usersRouter);
apiRouter.use('/roles', rolesRouter);
apiRouter.use('/gyms', gymsRouter);
apiRouter.use('/admin', adminRouter);
// Public (no login) except sending an enquiry.
apiRouter.use('/discover', discoveryRouter);
