import type { OpenAPIRegistry, RouteConfig } from '@asteasolutions/zod-to-openapi';
import { bearerAuth, errorResponses } from '../../utils/openapi.js';
import { z } from '../../utils/zod.js';
import { memberResponseSchema } from '../members/members.types.js';
import { assignTrainerBodySchema, memberParamsSchema } from '../members/members.validation.js';
import {
  cancelBodySchema,
  subscriptionParamsSchema,
} from '../subscriptions/subscriptions.validation.js';
import {
  clientDetailResponseSchema,
  clientListResponseSchema,
  clientParamsSchema,
  listClientsQuerySchema,
} from './my-clients.types.js';
import {
  loggedSessionResponseSchema,
  ptCreditListResponseSchema,
  ptCreditResponseSchema,
} from './pt-credits.types.js';
import {
  creditParamsSchema,
  listCreditsQuerySchema,
  logSessionBodySchema,
  sellPtPackageBodySchema,
  sessionParamsSchema,
  trainerBodySchema,
  voidSessionBodySchema,
} from './pt-credits.validation.js';
import { ptPackageListResponseSchema, ptPackageResponseSchema } from './pt-packages.types.js';
import {
  createPtPackageBodySchema,
  listPtPackagesQuerySchema,
  MAX_ACTIVE_PT_PACKAGES_PER_GYM,
  ptPackageParamsSchema,
  updatePtPackageBodySchema,
} from './pt-packages.validation.js';

const json = <T>(schema: T) => ({ content: { 'application/json': { schema } } });
const gymParams = z.object({ gymId: z.uuid() });
const creditPath = '/api/v1/gyms/{gymId}/pt-credits/{creditId}';

const TRAINER_RULES =
  'The trainer must be active staff with a trainer profile (`400 INVALID_TRAINER`, ' +
  '`400 NOT_A_TRAINER`) and, if their profile lists branches, work at the branch ' +
  '(`400 TRAINER_NOT_AT_BRANCH`).';

export function registerPtDocs(registry: OpenAPIRegistry): void {
  const catalog: RouteConfig[] = [
    {
      method: 'get',
      path: '/api/v1/gyms/{gymId}/pt-packages',
      summary: 'List PT packages · permission plans:read',
      request: { params: gymParams, query: listPtPackagesQuerySchema },
      responses: {
        200: { description: 'PT packages page.', ...json(ptPackageListResponseSchema) },
        ...errorResponses(400, 401, 403, 404),
      },
    },
    {
      method: 'post',
      path: '/api/v1/gyms/{gymId}/pt-packages',
      summary: 'Create a PT package · permission plans:manage',
      description:
        'Sold gym-wide, so branch-restricted managers cannot manage them (`403 BRANCH_RESTRICTED`). ' +
        `Names are unique per gym ignoring case (\`409 PT_PACKAGE_NAME_TAKEN\`). At most ${MAX_ACTIVE_PT_PACKAGES_PER_GYM} active (\`403 PT_PACKAGE_LIMIT_REACHED\`).`,
      request: { params: gymParams, body: json(createPtPackageBodySchema) },
      responses: {
        201: { description: 'Created.', ...json(ptPackageResponseSchema) },
        ...errorResponses(400, 401, 403, 404, 409),
      },
    },
    {
      method: 'get',
      path: '/api/v1/gyms/{gymId}/pt-packages/{packageId}',
      summary: 'Get a PT package · permission plans:read',
      request: { params: ptPackageParamsSchema },
      responses: {
        200: { description: 'PT package.', ...json(ptPackageResponseSchema) },
        ...errorResponses(400, 401, 403, 404),
      },
    },
    {
      method: 'patch',
      path: '/api/v1/gyms/{gymId}/pt-packages/{packageId}',
      summary: 'Update, archive or restore a PT package · permission plans:manage',
      description: 'Applies to future sales only; sold PT credits keep their terms.',
      request: { params: ptPackageParamsSchema, body: json(updatePtPackageBodySchema) },
      responses: {
        200: { description: 'Updated.', ...json(ptPackageResponseSchema) },
        ...errorResponses(400, 401, 403, 404, 409),
      },
    },
  ];

  const credits: RouteConfig[] = [
    {
      method: 'get',
      path: '/api/v1/gyms/{gymId}/members/{memberId}/pt-credits',
      summary: "A member's PT credits · permission members:read",
      request: { params: memberParamsSchema, query: listCreditsQuerySchema },
      responses: {
        200: { description: 'PT credits page.', ...json(ptCreditListResponseSchema) },
        ...errorResponses(400, 401, 403, 404),
      },
    },
    {
      method: 'post',
      path: '/api/v1/gyms/{gymId}/members/{memberId}/pt-credits',
      summary: 'Sell a PT package · permission subscriptions:write',
      description:
        "Valid from startDate for the package's validityDays. Same discount rules as " +
        `subscriptions (\`403 DISCOUNT_NOT_ALLOWED\`). \`409 PT_PACKAGE_ARCHIVED\`. ${TRAINER_RULES}`,
      request: { params: memberParamsSchema, body: json(sellPtPackageBodySchema) },
      responses: {
        201: { description: 'Sold.', ...json(ptCreditResponseSchema) },
        ...errorResponses(400, 401, 403, 404, 409),
      },
    },
    {
      method: 'post',
      path: '/api/v1/gyms/{gymId}/subscriptions/{subscriptionId}/pt-credit',
      summary: "Start using a plan's included PT sessions · permission subscriptions:write",
      description:
        'Creates the PT credit for the sessions included in the subscription, with a trainer. It ' +
        'follows the subscription (dates, freezes, cancellation). `409 NO_PT_INCLUDED`, ' +
        `\`409 PT_ALREADY_ACTIVATED\`, \`409 SUBSCRIPTION_ENDED\`. ${TRAINER_RULES}`,
      request: { params: subscriptionParamsSchema, body: json(trainerBodySchema) },
      responses: {
        201: { description: 'Activated.', ...json(ptCreditResponseSchema) },
        ...errorResponses(400, 401, 403, 404, 409),
      },
    },
    {
      method: 'get',
      path: creditPath,
      summary: 'Get a PT credit with its sessions · permission members:read',
      request: { params: creditParamsSchema },
      responses: {
        200: { description: 'PT credit.', ...json(ptCreditResponseSchema) },
        ...errorResponses(400, 401, 403, 404),
      },
    },
    {
      method: 'patch',
      path: creditPath,
      summary: 'Change the trainer · permission subscriptions:write',
      description: `Past sessions keep who delivered them. ${TRAINER_RULES}`,
      request: { params: creditParamsSchema, body: json(trainerBodySchema) },
      responses: {
        200: { description: 'Updated.', ...json(ptCreditResponseSchema) },
        ...errorResponses(400, 401, 403, 404, 409),
      },
    },
    {
      method: 'post',
      path: `${creditPath}/cancel`,
      summary: 'Cancel a PT credit · permission subscriptions:cancel',
      request: { params: creditParamsSchema, body: json(cancelBodySchema) },
      responses: {
        200: { description: 'Cancelled.', ...json(ptCreditResponseSchema) },
        ...errorResponses(400, 401, 403, 404, 409),
      },
    },
    {
      method: 'post',
      path: `${creditPath}/sessions`,
      summary: 'Log a delivered session · own credits, or permission pt:manage',
      description:
        "The credit's trainer logs their own sessions; pt:manage can log for any trainer. Others " +
        'get `404 PT_CREDIT_NOT_FOUND`. Uses one session (`409 NO_SESSIONS_LEFT`). The date must ' +
        'be within the last 7 days, inside the validity, and not on a frozen day (`400`).',
      request: { params: creditParamsSchema, body: json(logSessionBodySchema) },
      responses: {
        201: { description: 'Logged.', ...json(loggedSessionResponseSchema) },
        ...errorResponses(400, 401, 403, 404, 409),
      },
    },
    {
      method: 'post',
      path: `${creditPath}/sessions/{sessionId}/void`,
      summary: 'Void a session logged by mistake · permission pt:manage',
      description: 'The session stays for history and the credit gets it back.',
      request: { params: sessionParamsSchema, body: json(voidSessionBodySchema) },
      responses: {
        200: { description: 'Voided.', ...json(ptCreditResponseSchema) },
        ...errorResponses(400, 401, 403, 404, 409),
      },
    },
    {
      method: 'put',
      path: '/api/v1/gyms/{gymId}/members/{memberId}/assigned-trainer',
      summary: "Set or clear a member's assigned trainer · permission members:write",
      description: `Independent of PT. ${TRAINER_RULES}`,
      request: { params: memberParamsSchema, body: json(assignTrainerBodySchema) },
      responses: {
        200: { description: 'Member.', ...json(memberResponseSchema) },
        ...errorResponses(400, 401, 403, 404),
      },
    },
  ];

  const trainerView: RouteConfig[] = [
    {
      method: 'get',
      path: '/api/v1/gyms/{gymId}/my-clients',
      summary: "The signed-in trainer's clients · any staff role",
      description:
        'Members assigned to me, and members with PT sessions left with me. Limited fields: no ' +
        'email, address, date of birth, emergency contact, notes or payments.',
      request: { params: gymParams, query: listClientsQuerySchema },
      responses: {
        200: { description: 'Clients page.', ...json(clientListResponseSchema) },
        ...errorResponses(400, 401, 403, 404),
      },
    },
    {
      method: 'get',
      path: '/api/v1/gyms/{gymId}/my-clients/{memberId}',
      summary: 'One of my clients, with my PT credits for them · any staff role',
      description: 'Anyone else answers `404 CLIENT_NOT_FOUND`.',
      request: { params: clientParamsSchema },
      responses: {
        200: { description: 'Client.', ...json(clientDetailResponseSchema) },
        ...errorResponses(400, 401, 403, 404),
      },
    },
  ];

  const tagged: [RouteConfig[], string][] = [
    [catalog, 'PT packages'],
    [credits, 'Personal training'],
    [trainerView, 'Trainer'],
  ];
  for (const [routes, tag] of tagged) {
    for (const route of routes) {
      registry.registerPath({ ...route, tags: [tag], security: bearerAuth });
    }
  }
}
