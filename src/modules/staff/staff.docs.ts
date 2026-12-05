import type { OpenAPIRegistry, RouteConfig } from '@asteasolutions/zod-to-openapi';
import { bearerAuth, errorResponses } from '../../utils/openapi.js';
import { z } from '../../utils/zod.js';
import { staffProfileResponseSchema } from './staff-profiles.types.js';
import { updateStaffProfileBodySchema } from './staff-profiles.validation.js';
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
    {
      method: 'get',
      path: '/api/v1/gyms/{gymId}/staff/{staffId}/profile',
      summary: 'Get employment details · your own, or permission staff:hr',
      description:
        "Personal data. Anyone may read their own; reading someone else's needs `staff:hr` " +
        '(`403 INSUFFICIENT_ROLE`). Branch-restricted callers only see staff in their branches. ' +
        'Fields are null until first saved.',
      request: { params: staffParamsSchema },
      responses: {
        200: { description: 'Employment details.', ...json(staffProfileResponseSchema) },
        ...errorResponses(401, 403, 404),
      },
    },
    {
      method: 'patch',
      path: '/api/v1/gyms/{gymId}/staff/{staffId}/profile',
      summary: 'Update employment details · permission staff:hr',
      description:
        'Partial update; null clears a field. Seniority and branch rules as for staff ' +
        '(`403 ROLE_NOT_MANAGEABLE`, `403 BRANCH_RESTRICTED`). `400 INVALID_DATES` if leftOn ' +
        'is before joinedOn; `409 EMPLOYEE_CODE_TAKEN`. Pay is not stored here.',
      request: { params: staffParamsSchema, body: json(updateStaffProfileBodySchema) },
      responses: {
        200: { description: 'Updated.', ...json(staffProfileResponseSchema) },
        ...errorResponses(400, 401, 403, 404, 409),
      },
    },
  ];
  for (const route of routes) {
    registry.registerPath({ ...route, tags: ['Staff'], security: bearerAuth });
  }
}
