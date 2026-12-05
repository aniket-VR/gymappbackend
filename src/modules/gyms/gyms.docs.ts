import type { OpenAPIRegistry, RouteConfig } from '@asteasolutions/zod-to-openapi';
import { bearerAuth, errorResponses } from '../../utils/openapi.js';
import { z } from '../../utils/zod.js';
import {
  branchParamsSchema,
  createBranchBodySchema,
  listBranchesQuerySchema,
  updateBranchBodySchema,
} from './branches.validation.js';
import {
  branchListResponseSchema,
  branchResponseSchema,
  createGymResponseSchema,
  gymResponseSchema,
  myGymsResponseSchema,
} from './gyms.types.js';
import { createGymBodySchema, updateGymBodySchema } from './gyms.validation.js';

const json = <T>(schema: T) => ({ content: { 'application/json': { schema } } });
const gymParams = z.object({ gymId: z.uuid() });

const TENANT_NOTE =
  'Requires an active staff role in the gym with the permission shown. A gym you are not staff ' +
  'of answers `404 GYM_NOT_FOUND`; a suspended gym `403 GYM_SUSPENDED`; a missing permission ' +
  '`403 INSUFFICIENT_ROLE`.';

export function registerGymsDocs(registry: OpenAPIRegistry): void {
  const routes: (RouteConfig & { tags: string[] })[] = [
    {
      method: 'post',
      path: '/api/v1/gyms',
      tags: ['Gyms'],
      summary: 'Create a gym (you become its OWNER)',
      description:
        'Creates the gym and its first branch in one step. Requires a verified email ' +
        '(`403 EMAIL_NOT_VERIFIED`); at most 10 gyms per user (`403 GYM_LIMIT_REACHED`). A taken ' +
        'slug answers `409 SLUG_TAKEN`.',
      request: { body: json(createGymBodySchema) },
      responses: {
        201: { description: 'Gym created.', ...json(createGymResponseSchema) },
        ...errorResponses(400, 401, 403, 409),
      },
    },
    {
      method: 'get',
      path: '/api/v1/gyms/mine',
      tags: ['Gyms'],
      summary: 'Gyms where I am staff, with my role in each',
      responses: {
        200: { description: 'My gyms.', ...json(myGymsResponseSchema) },
        ...errorResponses(401),
      },
    },
    {
      method: 'get',
      path: '/api/v1/gyms/{gymId}',
      tags: ['Gyms'],
      summary: 'Get a gym · permission gym:read',
      description: TENANT_NOTE,
      request: { params: gymParams },
      responses: {
        200: { description: 'The gym.', ...json(gymResponseSchema) },
        ...errorResponses(401, 403, 404),
      },
    },
    {
      method: 'patch',
      path: '/api/v1/gyms/{gymId}',
      tags: ['Gyms'],
      summary: 'Update a gym · permission gym:update (OWNER)',
      description: TENANT_NOTE,
      request: { params: gymParams, body: json(updateGymBodySchema) },
      responses: {
        200: { description: 'Updated gym.', ...json(gymResponseSchema) },
        ...errorResponses(400, 401, 403, 404, 409),
      },
    },
    {
      method: 'get',
      path: '/api/v1/gyms/{gymId}/branches',
      tags: ['Branches'],
      summary: 'List branches · permission branches:read',
      description: `${TENANT_NOTE} Staff limited to specific branches see only those.`,
      request: { params: gymParams, query: listBranchesQuerySchema },
      responses: {
        200: { description: 'Branches.', ...json(branchListResponseSchema) },
        ...errorResponses(401, 403, 404),
      },
    },
    {
      method: 'post',
      path: '/api/v1/gyms/{gymId}/branches',
      tags: ['Branches'],
      summary: 'Add a branch · permission branches:write',
      description: `${TENANT_NOTE} Branch-restricted staff get \`403 BRANCH_RESTRICTED\`.`,
      request: { params: gymParams, body: json(createBranchBodySchema) },
      responses: {
        201: { description: 'Branch created.', ...json(branchResponseSchema) },
        ...errorResponses(400, 401, 403, 404, 409),
      },
    },
    {
      method: 'get',
      path: '/api/v1/gyms/{gymId}/branches/{branchId}',
      tags: ['Branches'],
      summary: 'Get a branch · permission branches:read',
      description: TENANT_NOTE,
      request: { params: branchParamsSchema },
      responses: {
        200: { description: 'The branch.', ...json(branchResponseSchema) },
        ...errorResponses(400, 401, 403, 404),
      },
    },
    {
      method: 'patch',
      path: '/api/v1/gyms/{gymId}/branches/{branchId}',
      tags: ['Branches'],
      summary: 'Update or deactivate a branch · permission branches:write',
      description: TENANT_NOTE,
      request: { params: branchParamsSchema, body: json(updateBranchBodySchema) },
      responses: {
        200: { description: 'Updated branch.', ...json(branchResponseSchema) },
        ...errorResponses(400, 401, 403, 404, 409),
      },
    },
  ];
  for (const route of routes) registry.registerPath({ ...route, security: bearerAuth });
}
