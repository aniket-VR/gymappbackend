import type { OpenAPIRegistry, RouteConfig } from '@asteasolutions/zod-to-openapi';
import { bearerAuth, type ErrorStatus, errorResponses } from '../../utils/openapi.js';
import { z } from '../../utils/zod.js';
import { responses } from './billing.types.js';
import {
  adminGymParamsSchema,
  adminInvoiceParamsSchema,
  adminInvoicesQuerySchema,
  adminPlanParamsSchema,
  adminRequestParamsSchema,
  adminRequestsQuerySchema,
  createPlatformPlanBodySchema,
  declineRequestBodySchema,
  gymInvoicesQuerySchema,
  gymRequestsQuerySchema,
  invoiceParamsSchema,
  issueInvoiceBodySchema,
  planRequestBodySchema,
  recordInvoicePaymentBodySchema,
  requestParamsSchema,
  updateGymBillingBodySchema,
  updatePlatformPlanBodySchema,
  voidInvoiceBodySchema,
} from './billing.validation.js';

const json = <T>(schema: T) => ({ content: { 'application/json': { schema } } });
const gymBase = '/api/v1/gyms/{gymId}/billing';
const gymParams = z.object({ gymId: z.uuid() });
const ADMIN = 'Platform administrators only (`403 PLATFORM_ADMIN_ONLY`).';

const STATUS_NOTE =
  "A gym's access is worked out from its free trial and its paid invoices: TRIAL, ACTIVE, " +
  'GRACE (access ended; everything works until `graceEndsOn`), READ_ONLY (after that: every ' +
  'gym-scoped write answers `402 SUBSCRIPTION_READ_ONLY` until an invoice is paid, except ' +
  'billing requests, editing the gym and revoking staff; reads and exports keep working). Tier ' +
  'limits answer `403 PLAN_LIMIT_REACHED` (with `details: [{ limit, max, current }]`) and ' +
  'missing features `403 FEATURE_NOT_IN_PLAN`.';

function route(
  config: Omit<RouteConfig, 'responses' | 'security'> & {
    ok: { status?: 200 | 201; description: string; schema: z.ZodType };
    errors: ErrorStatus[];
  },
): RouteConfig {
  const { ok, errors, ...rest } = config;
  return {
    ...rest,
    security: bearerAuth,
    responses: {
      [ok.status ?? 200]: { description: ok.description, ...json(ok.schema) },
      ...errorResponses(...errors),
    },
  };
}

export function registerBillingDocs(registry: OpenAPIRegistry): void {
  const gym = (config: Parameters<typeof route>[0]) =>
    registry.registerPath(route({ ...config, tags: ['Billing'] }));
  const admin = (config: Parameters<typeof route>[0]) =>
    registry.registerPath(
      route({
        ...config,
        tags: ['Platform admin'],
        description: `${ADMIN} ${config.description ?? ''}`.trim(),
      }),
    );

  // ----- Gym side ------------------------------------------------------------------------------
  gym({
    method: 'get',
    path: gymBase,
    summary: "The gym's GymConnect subscription: status, tier limits and usage",
    description: `Any staff member (\`gym:read\`). ${STATUS_NOTE}`,
    request: { params: gymParams },
    ok: { description: 'Status.', schema: responses.status },
    errors: [401, 403, 404],
  });
  gym({
    method: 'get',
    path: `${gymBase}/plans`,
    summary: 'Tiers on offer',
    description: 'OWNER, MANAGER (`billing:read`). Prices are GST-inclusive paise.',
    request: { params: gymParams },
    ok: { description: 'Tiers.', schema: responses.plans },
    errors: [401, 403, 404],
  });
  gym({
    method: 'get',
    path: `${gymBase}/invoices`,
    summary: "The gym's GymConnect invoices",
    description: 'OWNER, MANAGER (`billing:read`). Newest first. Pay OPEN ones offline.',
    request: { params: gymParams, query: gymInvoicesQuerySchema },
    ok: { description: 'Invoices page.', schema: responses.invoices },
    errors: [400, 401, 403, 404],
  });
  gym({
    method: 'get',
    path: `${gymBase}/invoices/{invoiceId}`,
    summary: 'One GymConnect invoice',
    description: 'OWNER, MANAGER (`billing:read`).',
    request: { params: invoiceParamsSchema },
    ok: { description: 'Invoice.', schema: responses.invoice },
    errors: [400, 401, 403, 404],
  });
  gym({
    method: 'get',
    path: `${gymBase}/plan-requests`,
    summary: 'Tier change requests',
    description: 'OWNER, MANAGER (`billing:read`).',
    request: { params: gymParams, query: gymRequestsQuerySchema },
    ok: { description: 'Requests page.', schema: responses.requests },
    errors: [400, 401, 403, 404],
  });
  gym({
    method: 'post',
    path: `${gymBase}/plan-requests`,
    summary: 'Ask for another tier or billing cycle',
    description:
      'OWNER only (`billing:manage`); allowed while read-only. GymConnect answers with an ' +
      'invoice (the request becomes FULFILLED) or declines it. One open request at a time ' +
      '(`409 PLAN_REQUEST_OPEN`); a tier below current usage is refused (`409 PLAN_TOO_SMALL`).',
    request: { params: gymParams, body: json(planRequestBodySchema) },
    ok: { status: 201, description: 'Request created.', schema: responses.request },
    errors: [400, 401, 403, 404, 409],
  });
  gym({
    method: 'post',
    path: `${gymBase}/plan-requests/{requestId}/cancel`,
    summary: 'Cancel an open tier change request',
    description: 'OWNER only (`billing:manage`); allowed while read-only.',
    request: { params: requestParamsSchema },
    ok: { description: 'Cancelled request.', schema: responses.request },
    errors: [400, 401, 403, 404, 409],
  });

  // ----- Platform admin ------------------------------------------------------------------------
  admin({
    method: 'get',
    path: '/api/v1/admin/platform-plans',
    summary: 'All tiers (archived included)',
    ok: { description: 'Tiers.', schema: responses.adminPlans },
    errors: [401, 403],
  });
  admin({
    method: 'post',
    path: '/api/v1/admin/platform-plans',
    summary: 'Create a tier',
    request: { body: json(createPlatformPlanBodySchema) },
    ok: { status: 201, description: 'Tier.', schema: responses.adminPlan },
    errors: [400, 401, 403, 409],
  });
  admin({
    method: 'patch',
    path: '/api/v1/admin/platform-plans/{planId}',
    summary: 'Edit, archive or make a tier the trial tier',
    description:
      'Limits and features apply at once to every gym on the tier; prices only to invoices ' +
      'issued afterwards. The trial tier cannot be archived (`409 TRIAL_PLAN_ARCHIVED`).',
    request: { params: adminPlanParamsSchema, body: json(updatePlatformPlanBodySchema) },
    ok: { description: 'Tier.', schema: responses.adminPlan },
    errors: [400, 401, 403, 404, 409],
  });
  admin({
    method: 'get',
    path: '/api/v1/admin/gyms/{gymId}/billing',
    summary: "A gym's subscription status and usage",
    request: { params: adminGymParamsSchema },
    ok: { description: 'Status.', schema: responses.adminGymBilling },
    errors: [400, 401, 403, 404],
  });
  admin({
    method: 'patch',
    path: '/api/v1/admin/gyms/{gymId}/billing',
    summary: "Extend a gym's trial or change its grace days",
    description: 'The reason is kept in the audit log.',
    request: { params: adminGymParamsSchema, body: json(updateGymBillingBodySchema) },
    ok: { description: 'Status.', schema: responses.adminGymBilling },
    errors: [400, 401, 403, 404],
  });
  admin({
    method: 'post',
    path: '/api/v1/admin/gyms/{gymId}/platform-invoices',
    summary: 'Issue an invoice to a gym',
    description:
      'GST-inclusive price of the tier and cycle, less any discount (with a reason). Numbered ' +
      'per financial year without gaps; seller, buyer and tier are copied onto it. The gym gets ' +
      'the tier for the period once the invoice is paid. Owners are notified.',
    request: { params: adminGymParamsSchema, body: json(issueInvoiceBodySchema) },
    ok: { status: 201, description: 'Invoice.', schema: responses.adminInvoice },
    errors: [400, 401, 403, 404, 409],
  });
  admin({
    method: 'get',
    path: '/api/v1/admin/platform-invoices',
    summary: 'All gyms’ invoices',
    request: { query: adminInvoicesQuerySchema },
    ok: { description: 'Invoices page.', schema: responses.adminInvoices },
    errors: [400, 401, 403],
  });
  admin({
    method: 'get',
    path: '/api/v1/admin/platform-invoices/{invoiceId}',
    summary: 'One invoice',
    request: { params: adminInvoiceParamsSchema },
    ok: { description: 'Invoice.', schema: responses.adminInvoice },
    errors: [400, 401, 403, 404],
  });
  admin({
    method: 'post',
    path: '/api/v1/admin/platform-invoices/{invoiceId}/payment',
    summary: 'Record the offline payment of an invoice (in full)',
    description: 'A read-only gym is writable again at once. Owners are notified.',
    request: { params: adminInvoiceParamsSchema, body: json(recordInvoicePaymentBodySchema) },
    ok: { description: 'Paid invoice.', schema: responses.adminInvoice },
    errors: [400, 401, 403, 404, 409],
  });
  admin({
    method: 'post',
    path: '/api/v1/admin/platform-invoices/{invoiceId}/void',
    summary: 'Void an invoice issued by mistake',
    description: 'Voiding a paid invoice also removes the access it gave (refunds are offline).',
    request: { params: adminInvoiceParamsSchema, body: json(voidInvoiceBodySchema) },
    ok: { description: 'Void invoice.', schema: responses.adminInvoice },
    errors: [400, 401, 403, 404, 409],
  });
  admin({
    method: 'get',
    path: '/api/v1/admin/platform-plan-requests',
    summary: 'Tier change requests from gyms',
    request: { query: adminRequestsQuerySchema },
    ok: { description: 'Requests page.', schema: responses.requests },
    errors: [400, 401, 403],
  });
  admin({
    method: 'post',
    path: '/api/v1/admin/platform-plan-requests/{requestId}/decline',
    summary: 'Decline a tier change request',
    description: 'To accept one, issue an invoice with its `planRequestId`.',
    request: { params: adminRequestParamsSchema, body: json(declineRequestBodySchema) },
    ok: { description: 'Declined request.', schema: responses.request },
    errors: [400, 401, 403, 404, 409],
  });
}
