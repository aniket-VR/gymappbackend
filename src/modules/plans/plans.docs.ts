import type { OpenAPIRegistry, RouteConfig } from '@asteasolutions/zod-to-openapi';
import { bearerAuth, errorResponses } from '../../utils/openapi.js';
import { z } from '../../utils/zod.js';
import { planListResponseSchema, planResponseSchema } from './plans.types.js';
import {
  createPlanBodySchema,
  listPlansQuerySchema,
  MAX_ACTIVE_PLANS_PER_GYM,
  planParamsSchema,
  updatePlanBodySchema,
} from './plans.validation.js';

const json = <T>(schema: T) => ({ content: { 'application/json': { schema } } });

const BRANCH_RULES =
  'Branch-restricted staff can only manage plans limited to their own branches ' +
  '(`403 BRANCH_RESTRICTED`). Branches must belong to the gym (`400 INVALID_BRANCH`).';
const LIMIT_RULE = `At most ${MAX_ACTIVE_PLANS_PER_GYM} active plans per gym (\`403 PLAN_LIMIT_REACHED\`).`;

export function registerPlansDocs(registry: OpenAPIRegistry): void {
  const routes: RouteConfig[] = [
    {
      method: 'get',
      path: '/api/v1/gyms/{gymId}/plans',
      summary: 'List membership plans · permission plans:read',
      description:
        'Active plans by default (`status=ARCHIVED` for retired ones), sorted by sortOrder then ' +
        'name. Branch-restricted staff see gym-wide plans and plans valid at their branches.',
      request: { params: z.object({ gymId: z.uuid() }), query: listPlansQuerySchema },
      responses: {
        200: { description: 'Plans page.', ...json(planListResponseSchema) },
        ...errorResponses(400, 401, 403, 404),
      },
    },
    {
      method: 'post',
      path: '/api/v1/gyms/{gymId}/plans',
      summary: 'Create a membership plan · permission plans:manage',
      description:
        'Amounts are integer paise, GST included; the response shows the GST they contain. ' +
        `Names are unique per gym, ignoring case (\`409 PLAN_NAME_TAKEN\`). ${LIMIT_RULE} ` +
        BRANCH_RULES,
      request: { params: z.object({ gymId: z.uuid() }), body: json(createPlanBodySchema) },
      responses: {
        201: { description: 'Created.', ...json(planResponseSchema) },
        ...errorResponses(400, 401, 403, 404, 409),
      },
    },
    {
      method: 'get',
      path: '/api/v1/gyms/{gymId}/plans/{planId}',
      summary: 'Get a membership plan · permission plans:read',
      request: { params: planParamsSchema },
      responses: {
        200: { description: 'Plan.', ...json(planResponseSchema) },
        ...errorResponses(400, 401, 403, 404),
      },
    },
    {
      method: 'patch',
      path: '/api/v1/gyms/{gymId}/plans/{planId}',
      summary: 'Update, archive or restore a membership plan · permission plans:manage',
      description:
        'Changes apply to future sales only; memberships already sold keep their terms. ' +
        'Plans are never deleted: set `status` to ARCHIVED to stop selling one, ACTIVE to ' +
        `restore it. ${LIMIT_RULE} ${BRANCH_RULES}`,
      request: { params: planParamsSchema, body: json(updatePlanBodySchema) },
      responses: {
        200: { description: 'Updated.', ...json(planResponseSchema) },
        ...errorResponses(400, 401, 403, 404, 409),
      },
    },
  ];
  for (const route of routes) {
    registry.registerPath({ ...route, tags: ['Membership plans'], security: bearerAuth });
  }
}
