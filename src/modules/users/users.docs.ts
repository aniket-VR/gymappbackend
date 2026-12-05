import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { bearerAuth, errorResponses } from '../../utils/openapi.js';
import { userResponseSchema } from './users.types.js';
import { updateMeBodySchema } from './users.validation.js';

export function registerUsersDocs(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get',
    path: '/api/v1/users/me',
    tags: ['Users'],
    summary: 'Get the signed-in user',
    security: bearerAuth,
    responses: {
      200: {
        description: 'The current user.',
        content: { 'application/json': { schema: userResponseSchema } },
      },
      ...errorResponses(401, 403),
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/api/v1/users/me',
    tags: ['Users'],
    summary: 'Update the signed-in user',
    description: 'Only `fullName` and `phone` can be changed here. Unknown fields are rejected.',
    security: bearerAuth,
    request: {
      body: { content: { 'application/json': { schema: updateMeBodySchema } } },
    },
    responses: {
      200: {
        description: 'The updated user.',
        content: { 'application/json': { schema: userResponseSchema } },
      },
      ...errorResponses(400, 401, 403, 409),
    },
  });
}
