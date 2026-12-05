import { Router } from 'express';
import { authRouter } from './auth/auth.routes.js';
import { healthRouter } from './health/health.routes.js';
import { usersRouter } from './users/users.routes.js';

/** All business-module routers, mounted under /api/v1 by app.ts. */
export const apiRouter = Router();

apiRouter.use('/health', healthRouter);
apiRouter.use('/auth', authRouter);
apiRouter.use('/users', usersRouter);
