import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { bearerAuth, errorResponses } from '../../utils/openapi.js';
import { rolesResponseSchema } from './roles.types.js';

export function registerRolesDocs(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get',
    path: '/api/v1/roles',
    tags: ['Roles'],
    summary: 'List gym staff roles and their permissions',
    security: bearerAuth,
    responses: {
      200: {
        description: 'Role catalogue.',
        content: { 'application/json': { schema: rolesResponseSchema } },
      },
      ...errorResponses(401),
    },
  });
}
