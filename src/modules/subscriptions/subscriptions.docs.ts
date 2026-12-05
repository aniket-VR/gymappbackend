import type { OpenAPIRegistry, RouteConfig } from '@asteasolutions/zod-to-openapi';
import { bearerAuth, errorResponses } from '../../utils/openapi.js';
import { memberParamsSchema } from '../members/members.validation.js';
import {
  subscriptionListResponseSchema,
  subscriptionResponseSchema,
} from './subscriptions.types.js';
import {
  cancelBodySchema,
  freezeBodySchema,
  freezeParamsSchema,
  listSubscriptionsQuerySchema,
  MAX_DISCOUNT_BPS_WITHOUT_APPROVAL,
  sellSubscriptionBodySchema,
  subscriptionParamsSchema,
} from './subscriptions.validation.js';

const json = <T>(schema: T) => ({ content: { 'application/json': { schema } } });
const subscriptionPath = '/api/v1/gyms/{gymId}/subscriptions/{subscriptionId}';

export function registerSubscriptionsDocs(registry: OpenAPIRegistry): void {
  const routes: RouteConfig[] = [
    {
      method: 'get',
      path: '/api/v1/gyms/{gymId}/members/{memberId}/subscriptions',
      summary: "A member's subscriptions · permission members:read",
      description: 'Newest first, cancelled ones included.',
      request: { params: memberParamsSchema, query: listSubscriptionsQuerySchema },
      responses: {
        200: { description: 'Subscriptions page.', ...json(subscriptionListResponseSchema) },
        ...errorResponses(400, 401, 403, 404),
      },
    },
    {
      method: 'post',
      path: '/api/v1/gyms/{gymId}/members/{memberId}/subscriptions',
      summary: 'Sell or renew a plan · permission subscriptions:write',
      description:
        "Copies the plan's terms (later plan edits do not change it). The admission fee is added " +
        "on the member's first subscription. Without startDate it starts the day after the " +
        'current subscription ends (renewal) or today. Errors: `409 SUBSCRIPTION_OVERLAP`, ' +
        '`409 PLAN_ARCHIVED`, `409 MEMBER_ARCHIVED`, `400 PLAN_NOT_VALID_AT_BRANCH`, ' +
        `\`403 DISCOUNT_NOT_ALLOWED\` (over ${MAX_DISCOUNT_BPS_WITHOUT_APPROVAL / 100}% without ` +
        'discounts:unlimited), `403 BRANCH_RESTRICTED`. Payment is recorded in a later phase.',
      request: { params: memberParamsSchema, body: json(sellSubscriptionBodySchema) },
      responses: {
        201: { description: 'Sold.', ...json(subscriptionResponseSchema) },
        ...errorResponses(400, 401, 403, 404, 409),
      },
    },
    {
      method: 'get',
      path: subscriptionPath,
      summary: 'Get a subscription · permission members:read',
      request: { params: subscriptionParamsSchema },
      responses: {
        200: { description: 'Subscription.', ...json(subscriptionResponseSchema) },
        ...errorResponses(400, 401, 403, 404),
      },
    },
    {
      method: 'post',
      path: `${subscriptionPath}/freezes`,
      summary: 'Freeze a subscription · permission subscriptions:write',
      description:
        "Within the plan's freeze allowance; only once the subscription has started, never in " +
        'the past. Extends the end date (and any queued renewal) by the frozen days. Errors: ' +
        '`409 FREEZE_NOT_ALLOWED`, `409 FREEZE_ALLOWANCE_EXCEEDED`, `409 FREEZE_OVERLAP`, ' +
        '`409 SUBSCRIPTION_NOT_STARTED`, `409 SUBSCRIPTION_ENDED`, `409 SUBSCRIPTION_CANCELLED`.',
      request: { params: subscriptionParamsSchema, body: json(freezeBodySchema) },
      responses: {
        201: { description: 'Frozen.', ...json(subscriptionResponseSchema) },
        ...errorResponses(400, 401, 403, 404, 409),
      },
    },
    {
      method: 'delete',
      path: `${subscriptionPath}/freezes/{freezeId}`,
      summary: 'End a freeze early · permission subscriptions:write',
      description:
        'A scheduled freeze is removed; a running one ends yesterday. Unused days return to the ' +
        'allowance and come off the end date. `409 FREEZE_ALREADY_ENDED`.',
      request: { params: freezeParamsSchema },
      responses: {
        200: { description: 'Updated subscription.', ...json(subscriptionResponseSchema) },
        ...errorResponses(400, 401, 403, 404, 409),
      },
    },
    {
      method: 'post',
      path: `${subscriptionPath}/cancel`,
      summary: 'Cancel a subscription · permission subscriptions:cancel',
      description:
        'Only before it ends (`409 SUBSCRIPTION_ENDED`). Kept for history; refunds are handled ' +
        'with payments.',
      request: { params: subscriptionParamsSchema, body: json(cancelBodySchema) },
      responses: {
        200: { description: 'Cancelled.', ...json(subscriptionResponseSchema) },
        ...errorResponses(400, 401, 403, 404, 409),
      },
    },
  ];
  for (const route of routes) {
    registry.registerPath({ ...route, tags: ['Subscriptions'], security: bearerAuth });
  }
}
