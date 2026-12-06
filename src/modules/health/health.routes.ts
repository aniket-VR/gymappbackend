import { Router } from 'express';
import { getHealth, getLiveness, getReadiness } from './health.controller.js';

/** Mounted at /health. Public and not rate limited (Docker and proxies poll them). */
export const healthRouter = Router();

healthRouter.get('/', getHealth);
healthRouter.get('/live', getLiveness);
healthRouter.get('/ready', getReadiness);
