import type { OpenAPIRegistry, RouteConfig } from '@asteasolutions/zod-to-openapi';
import { bearerAuth, errorResponses } from '../../utils/openapi.js';
import { z } from '../../utils/zod.js';
import { staffParamsSchema } from '../staff/staff.validation.js';
import { trainerListResponseSchema, trainerResponseSchema } from './trainers.types.js';
import {
  createTrainerProfileBodySchema,
  listTrainersQuerySchema,
  updateTrainerProfileBodySchema,
} from './trainers.validation.js';

const json = <T>(schema: T) => ({ content: { 'application/json': { schema } } });
const profilePath = '/api/v1/gyms/{gymId}/staff/{staffId}/trainer-profile';

const MANAGE_RULES =
  "Changing someone else's profile follows the staff seniority and branch rules " +
  '(`403 ROLE_NOT_MANAGEABLE`, `403 BRANCH_RESTRICTED`). Trainer branches must lie inside the ' +
  "trainer's staff branch access (`400 BRANCH_OUTSIDE_STAFF_ACCESS`).";

export function registerTrainersDocs(registry: OpenAPIRegistry): void {
  const routes: RouteConfig[] = [
    {
      method: 'get',
      path: '/api/v1/gyms/{gymId}/trainers',
      summary: 'Trainer directory · permission trainers:read',
      description:
        'Active staff with a trainer profile, sorted by name. Filter by specialization or ' +
        'branch. Branch-restricted staff see trainers working at their branches.',
      request: { params: z.object({ gymId: z.uuid() }), query: listTrainersQuerySchema },
      responses: {
        200: { description: 'Trainers page.', ...json(trainerListResponseSchema) },
        ...errorResponses(400, 401, 403, 404),
      },
    },
    {
      method: 'get',
      path: profilePath,
      summary: 'Get a trainer profile · permission trainers:read',
      request: { params: staffParamsSchema },
      responses: {
        200: { description: 'Trainer.', ...json(trainerResponseSchema) },
        ...errorResponses(401, 403, 404),
      },
    },
    {
      method: 'post',
      path: profilePath,
      summary: 'Make a staff member a trainer · permission trainers:manage',
      description: `Any role can also be a trainer. \`409 TRAINER_PROFILE_EXISTS\`. ${MANAGE_RULES}`,
      request: { params: staffParamsSchema, body: json(createTrainerProfileBodySchema) },
      responses: {
        201: { description: 'Created.', ...json(trainerResponseSchema) },
        ...errorResponses(400, 401, 403, 404, 409),
      },
    },
    {
      method: 'patch',
      path: profilePath,
      summary: 'Update a trainer profile · own profile, or permission trainers:manage',
      description:
        'Trainers may edit their own bio, experienceYears, specializations, certifications and ' +
        'languages. branchIds and isPublic need trainers:manage (`403 TRAINER_FIELDS_RESTRICTED`). ' +
        MANAGE_RULES,
      request: { params: staffParamsSchema, body: json(updateTrainerProfileBodySchema) },
      responses: {
        200: { description: 'Updated.', ...json(trainerResponseSchema) },
        ...errorResponses(400, 401, 403, 404, 409),
      },
    },
    {
      method: 'delete',
      path: profilePath,
      summary: 'Remove a trainer profile · permission trainers:manage',
      description: `The staff record and role are kept. ${MANAGE_RULES}`,
      request: { params: staffParamsSchema },
      responses: { 204: { description: 'Removed.' }, ...errorResponses(401, 403, 404) },
    },
  ];
  for (const route of routes) {
    registry.registerPath({ ...route, tags: ['Trainers'], security: bearerAuth });
  }
}
