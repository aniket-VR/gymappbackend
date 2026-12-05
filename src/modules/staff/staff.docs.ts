import type { OpenAPIRegistry, RouteConfig } from '@asteasolutions/zod-to-openapi';
import { bearerAuth, errorResponses } from '../../utils/openapi.js';
import { z } from '../../utils/zod.js';
import { staffListResponseSchema, staffResponseSchema } from './staff.types.js';
import {
  addStaffBodySchema,
  listStaffQuerySchema,
  staffParamsSchema,
  updateStaffBodySchema,
} from './staff.validation.js';

const json = <T>(schema: T) => ({ content: { 'application/json': { schema } } });
const gymParams = z.object({ gymId: z.uuid() });

const RULES =
  'Rules: you can only manage, and only grant, roles ranked below yours (OWNER may manage ' +
  'anyone) → `403 ROLE_NOT_MANAGEABLE`; you cannot change yourself → `400 CANNOT_MODIFY_SELF`; ' +
  'the last OWNER cannot be demoted or revoked → `409 LAST_OWNER`; branch-restricted managers ' +
  'stay within their branches → `403 BRANCH_RESTRICTED`.';

export function registerStaffDocs(registry: OpenAPIRegistry): void {
  const routes: RouteConfig[] = [
    {
      method: 'get',
      path: '/api/v1/gyms/{gymId}/staff',
      summary: 'List staff · permission staff:read',
      request: { params: gymParams, query: listStaffQuerySchema },
      responses: {
        200: { description: 'Staff page.', ...json(staffListResponseSchema) },
        ...errorResponses(400, 401, 403, 404),
      },
    },
    {
      method: 'post',
      path: '/api/v1/gyms/{gymId}/staff',
      summary: 'Add a staff member · permission staff:manage',
      description:
        `The person must already have a GymConnect account (\`404 USER_NOT_FOUND\`). Re-adding a ` +
        `revoked member re-activates them. ${RULES}`,
      request: { params: gymParams, body: json(addStaffBodySchema) },
      responses: {
        201: { description: 'Staff added.', ...json(staffResponseSchema) },
        ...errorResponses(400, 401, 403, 404, 409),
      },
    },
    {
      method: 'patch',
      path: '/api/v1/gyms/{gymId}/staff/{staffId}',
      summary: 'Change role or branch access · permission staff:manage',
      description: RULES,
      request: { params: staffParamsSchema, body: json(updateStaffBodySchema) },
      responses: {
        200: { description: 'Updated.', ...json(staffResponseSchema) },
        ...errorResponses(400, 401, 403, 404, 409),
      },
    },
    {
      method: 'delete',
      path: '/api/v1/gyms/{gymId}/staff/{staffId}',
      summary: 'Revoke a staff member · permission staff:manage',
      description: `Takes effect on their next request. ${RULES}`,
      request: { params: staffParamsSchema },
      responses: { 204: { description: 'Revoked.' }, ...errorResponses(400, 401, 403, 404, 409) },
    },
  ];
  for (const route of routes) {
    registry.registerPath({ ...route, tags: ['Staff'], security: bearerAuth });
  }
}
