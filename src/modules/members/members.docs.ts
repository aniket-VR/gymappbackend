import type { OpenAPIRegistry, RouteConfig } from '@asteasolutions/zod-to-openapi';
import { bearerAuth, errorResponses } from '../../utils/openapi.js';
import { z } from '../../utils/zod.js';
import { memberListResponseSchema, memberResponseSchema } from './members.types.js';
import {
  createMemberBodySchema,
  listMembersQuerySchema,
  memberParamsSchema,
  updateMemberBodySchema,
} from './members.validation.js';
import { myMembershipParamsSchema, myMembershipsResponseSchema } from './my-memberships.types.js';

const json = <T>(schema: T) => ({ content: { 'application/json': { schema } } });
const membersPath = '/api/v1/gyms/{gymId}/members';
const memberPath = `${membersPath}/{memberId}`;

const SCOPE =
  'Branch-restricted staff only see and manage members whose home branch is one of theirs ' +
  '(others answer `404 MEMBER_NOT_FOUND`; choosing another branch is `403 BRANCH_RESTRICTED`).';

export function registerMembersDocs(registry: OpenAPIRegistry): void {
  const routes: RouteConfig[] = [
    {
      method: 'get',
      path: membersPath,
      summary: 'List members · permission members:read',
      description: `Active members by default (\`status=ARCHIVED\` for former ones), sorted by name. Each includes a membership summary. ${SCOPE}`,
      request: { params: z.object({ gymId: z.uuid() }), query: listMembersQuerySchema },
      responses: {
        200: { description: 'Members page.', ...json(memberListResponseSchema) },
        ...errorResponses(400, 401, 403, 404),
      },
    },
    {
      method: 'post',
      path: membersPath,
      summary: 'Register a member · permission members:write',
      description:
        'No app account is needed. The member gets the next member number. The home branch must ' +
        `be active (\`400 BRANCH_INACTIVE\`). ${SCOPE}`,
      request: { params: z.object({ gymId: z.uuid() }), body: json(createMemberBodySchema) },
      responses: {
        201: { description: 'Registered.', ...json(memberResponseSchema) },
        ...errorResponses(400, 401, 403, 404),
      },
    },
    {
      method: 'get',
      path: memberPath,
      summary: 'Get a member · permission members:read',
      request: { params: memberParamsSchema },
      responses: {
        200: { description: 'Member.', ...json(memberResponseSchema) },
        ...errorResponses(400, 401, 403, 404),
      },
    },
    {
      method: 'patch',
      path: memberPath,
      summary: 'Update, archive or restore a member · permission members:write',
      description:
        'Archiving is refused while a subscription is running or upcoming ' +
        `(\`409 MEMBER_HAS_ACTIVE_SUBSCRIPTION\`). ${SCOPE}`,
      request: { params: memberParamsSchema, body: json(updateMemberBodySchema) },
      responses: {
        200: { description: 'Updated.', ...json(memberResponseSchema) },
        ...errorResponses(400, 401, 403, 404, 409),
      },
    },
    {
      method: 'post',
      path: `${memberPath}/account-link`,
      summary: 'Link the member to their app account · permission members:write',
      description:
        "Links the verified GymConnect account that uses the member's email, so the member app " +
        'shows this membership. `400 MEMBER_EMAIL_MISSING`, `404 ACCOUNT_NOT_FOUND` (no verified ' +
        'account), `409 ACCOUNT_ALREADY_LINKED` (to another member of this gym), ' +
        '`409 MEMBER_ALREADY_LINKED`.',
      request: { params: memberParamsSchema },
      responses: {
        200: { description: 'Linked.', ...json(memberResponseSchema) },
        ...errorResponses(400, 401, 403, 404, 409),
      },
    },
    {
      method: 'delete',
      path: `${memberPath}/account-link`,
      summary: 'Unlink the member from their app account · permission members:write',
      request: { params: memberParamsSchema },
      responses: {
        200: { description: 'Unlinked.', ...json(memberResponseSchema) },
        ...errorResponses(400, 401, 403, 404),
      },
    },
  ];
  for (const route of routes) {
    registry.registerPath({ ...route, tags: ['Members'], security: bearerAuth });
  }

  const memberApp: RouteConfig[] = [
    {
      method: 'get',
      path: '/api/v1/users/me/memberships',
      summary: "The signed-in user's gym memberships (member app)",
      description:
        'Every gym member record linked to this account, with recent subscriptions. Staff notes, ' +
        'discount details and staff identities are never included.',
      responses: {
        200: { description: 'Memberships.', ...json(myMembershipsResponseSchema) },
        ...errorResponses(401),
      },
    },
    {
      method: 'delete',
      path: '/api/v1/users/me/memberships/{memberId}',
      summary: 'Unlink my account from a gym membership (member app)',
      description: 'The gym keeps its member record; it is just no longer linked to this account.',
      request: { params: myMembershipParamsSchema },
      responses: { 204: { description: 'Unlinked.' }, ...errorResponses(400, 401, 404) },
    },
  ];
  for (const route of memberApp) {
    registry.registerPath({ ...route, tags: ['Member app'], security: bearerAuth });
  }
}
