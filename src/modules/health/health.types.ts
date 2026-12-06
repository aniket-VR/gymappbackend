import { z } from '../../utils/zod.js';

export const healthDataSchema = z
  .object({
    status: z.enum(['ok', 'degraded']).openapi({
      description: '"ok" when every dependency is healthy, "degraded" otherwise.',
      example: 'ok',
    }),
    database: z.enum(['up', 'down']).openapi({
      description: 'Result of a live connectivity check against PostgreSQL.',
      example: 'up',
    }),
    version: z.string().openapi({ description: 'Application version.', example: '0.1.0' }),
    timestamp: z.iso.datetime().openapi({
      description: 'Current server time in UTC (ISO-8601).',
      example: '2026-11-17T05:30:00.000Z',
    }),
  })
  .openapi('HealthData');

export const healthResponseSchema = z.object({ data: healthDataSchema }).openapi('HealthResponse');

export type HealthData = z.infer<typeof healthDataSchema>;

export const livenessResponseSchema = z
  .object({ data: z.object({ status: z.literal('ok') }) })
  .openapi('LivenessResponse');

export const readinessDataSchema = z
  .object({
    status: z.enum(['ready', 'not_ready']),
    checks: z.object({
      database: z.enum(['up', 'down']),
      migrations: z.enum(['applied', 'pending', 'unknown']).openapi({
        description:
          'pending: the database lacks a migration this build expects. unknown: not checked ' +
          '(database down, or the build ships no migrations folder).',
      }),
      redis: z.enum(['up', 'down', 'not_configured']),
      shuttingDown: z.boolean(),
    }),
  })
  .openapi('ReadinessData');

export const readinessResponseSchema = z
  .object({ data: readinessDataSchema })
  .openapi('ReadinessResponse');

export type ReadinessData = z.infer<typeof readinessDataSchema>;
