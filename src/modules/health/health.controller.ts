import type { RequestHandler } from 'express';
import type { ApiSuccessResponse } from '../../types/api.js';
import * as healthService from './health.service.js';
import type { HealthData, ReadinessData } from './health.types.js';

export const getHealth: RequestHandler = async (_req, res) => {
  const health = await healthService.getHealth();
  const body: ApiSuccessResponse<HealthData> = { data: health };

  // 503 lets load balancers and orchestrators stop routing traffic to an unhealthy instance.
  res.status(health.status === 'ok' ? 200 : 503).json(body);
};

export const getLiveness: RequestHandler = (_req, res) => {
  res.set('Cache-Control', 'no-store').json({ data: healthService.getLiveness() });
};

export const getReadiness: RequestHandler = async (_req, res) => {
  const readiness = await healthService.getReadiness();
  const body: ApiSuccessResponse<ReadinessData> = { data: readiness };
  res
    .status(readiness.status === 'ready' ? 200 : 503)
    .set('Cache-Control', 'no-store')
    .json(body);
};
