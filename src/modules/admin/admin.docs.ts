import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { bearerAuth, errorResponses } from '../../utils/openapi.js';
import { paginationMetaSchema } from '../../utils/pagination.js';
import { z } from '../../utils/zod.js';
import { gymResponseSchema, gymSchema } from '../gyms/gyms.types.js';
import { gymParamsSchema, gymStatusBodySchema, listGymsQuerySchema } from './admin.validation.js';

const json = <T>(schema: T) => ({ content: { 'application/json': { schema } } });
const NOTE = 'Platform administrators only (`403 PLATFORM_ADMIN_ONLY`).';

export function registerAdminDocs(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get',
    path: '/api/v1/admin/gyms',
    tags: ['Platform admin'],
    summary: 'List all gyms',
    description: NOTE,
    security: bearerAuth,
    request: { query: listGymsQuerySchema },
    responses: {
      200: {
        description: 'Gyms page.',
        ...json(
          z
            .object({ data: z.array(gymSchema), meta: paginationMetaSchema })
            .openapi('GymListResponse'),
        ),
      },
      ...errorResponses(400, 401, 403),
    },
  });
  registry.registerPath({
    method: 'patch',
    path: '/api/v1/admin/gyms/{gymId}/status',
    tags: ['Platform admin'],
    summary: 'Suspend or re-activate a gym',
    description: `${NOTE} Suspension blocks all staff access to the gym immediately.`,
    security: bearerAuth,
    request: { params: gymParamsSchema, body: json(gymStatusBodySchema) },
    responses: {
      200: { description: 'Updated gym.', ...json(gymResponseSchema) },
      ...errorResponses(400, 401, 403, 404),
    },
  });
}
