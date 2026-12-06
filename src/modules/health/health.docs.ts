import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import {
  healthResponseSchema,
  livenessResponseSchema,
  readinessResponseSchema,
} from './health.types.js';

export function registerHealthDocs(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get',
    path: '/api/v1/health',
    tags: ['Health'],
    summary: 'Service health check',
    description:
      'Reports application status, database connectivity, version and the current UTC time. ' +
      'Responds 503 when the database is unreachable.',
    responses: {
      200: {
        description: 'The application and its database are healthy.',
        content: { 'application/json': { schema: healthResponseSchema } },
      },
      503: {
        description: 'The application is running but the database is unreachable.',
        content: { 'application/json': { schema: healthResponseSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/api/v1/health/live',
    tags: ['Health'],
    summary: 'Liveness probe',
    description: 'The process is running. Checks no dependency; restart the container if it fails.',
    responses: {
      200: {
        description: 'Alive.',
        content: { 'application/json': { schema: livenessResponseSchema } },
      },
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/api/v1/health/ready',
    tags: ['Health'],
    summary: 'Readiness probe',
    description:
      'The API can serve traffic: PostgreSQL answers, every migration this build expects is ' +
      'applied, Redis answers (when configured) and the server is not shutting down.',
    responses: {
      200: {
        description: 'Ready.',
        content: { 'application/json': { schema: readinessResponseSchema } },
      },
      503: {
        description: 'Not ready (see `checks`).',
        content: { 'application/json': { schema: readinessResponseSchema } },
      },
    },
  });
}
