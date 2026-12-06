import type { OpenAPIRegistry, RouteConfig } from '@asteasolutions/zod-to-openapi';
import { bearerAuth, type ErrorStatus, errorResponses } from '../../utils/openapi.js';
import { z } from '../../utils/zod.js';
import { responses } from './leads.types.js';
import {
  convertLeadBodySchema,
  leadParamsSchema,
  listLeadsQuerySchema,
  listMyEnquiriesQuerySchema,
  myLeadParamsSchema,
  updateLeadBodySchema,
} from './leads.validation.js';

const json = <T>(schema: T) => ({ content: { 'application/json': { schema } } });
const base = '/api/v1/gyms/{gymId}/leads';
const gymParams = z.object({ gymId: z.uuid() });

function route(
  config: Omit<RouteConfig, 'responses' | 'security'> & {
    ok: { description: string; schema: z.ZodType };
    errors: ErrorStatus[];
  },
): RouteConfig {
  const { ok, errors, ...rest } = config;
  return {
    ...rest,
    security: bearerAuth,
    responses: {
      200: { description: ok.description, ...json(ok.schema) },
      ...errorResponses(...errors),
    },
  };
}

export function registerLeadsDocs(registry: OpenAPIRegistry): void {
  const staff = (config: Parameters<typeof route>[0]) =>
    registry.registerPath(route({ ...config, tags: ['Leads'] }));
  const me = (config: Parameters<typeof route>[0]) =>
    registry.registerPath(route({ ...config, tags: ['My enquiries'] }));
  const READ = 'OWNER, MANAGER, RECEPTIONIST (`leads:read`), within their branches.';
  const MANAGE = 'OWNER, MANAGER, RECEPTIONIST (`leads:manage`), within their branches.';

  staff({
    method: 'get',
    path: base,
    summary: 'Enquiries and trial requests',
    description: `${READ} Newest first.`,
    request: { params: gymParams, query: listLeadsQuerySchema },
    ok: { description: 'Leads page.', schema: responses.leads },
    errors: [400, 401, 403, 404],
  });
  staff({
    method: 'get',
    path: `${base}/{leadId}`,
    summary: 'One lead',
    description: READ,
    request: { params: leadParamsSchema },
    ok: { description: 'Lead.', schema: responses.lead },
    errors: [400, 401, 403, 404],
  });
  staff({
    method: 'patch',
    path: `${base}/{leadId}`,
    summary: 'Mark contacted or closed, reopen, or set the note',
    description: `${MANAGE} A converted lead cannot change status (\`409 LEAD_NOT_OPEN\`).`,
    request: { params: leadParamsSchema, body: json(updateLeadBodySchema) },
    ok: { description: 'Lead.', schema: responses.lead },
    errors: [400, 401, 403, 404, 409],
  });
  staff({
    method: 'post',
    path: `${base}/{leadId}/convert`,
    summary: 'Convert an open lead into a member',
    description:
      `${MANAGE} Also needs \`members:write\`. With \`memberId\`, marks the lead as that ` +
      "existing member; otherwise creates a member from the lead's name, phone and email (it " +
      'still needs a plan sold). A new member is linked to the app account that sent the ' +
      'enquiry, unless that account is already a member here.',
    request: { params: leadParamsSchema, body: json(convertLeadBodySchema) },
    ok: { description: 'Converted lead.', schema: responses.lead },
    errors: [400, 401, 403, 404, 409],
  });

  me({
    method: 'get',
    path: '/api/v1/users/me/enquiries',
    summary: 'Enquiries I sent',
    request: { query: listMyEnquiriesQuerySchema },
    ok: { description: 'Enquiries page.', schema: responses.enquiries },
    errors: [400, 401],
  });
  me({
    method: 'post',
    path: '/api/v1/users/me/enquiries/{leadId}/withdraw',
    summary: 'Withdraw an open enquiry',
    request: { params: myLeadParamsSchema },
    ok: { description: 'Withdrawn enquiry.', schema: responses.enquiry },
    errors: [400, 401, 404, 409],
  });
}
