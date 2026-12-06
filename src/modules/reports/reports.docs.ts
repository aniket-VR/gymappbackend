import type {
  OpenAPIRegistry,
  RouteConfig,
  ZodMediaTypeObject,
} from '@asteasolutions/zod-to-openapi';
import { bearerAuth, errorResponses } from '../../utils/openapi.js';
import { z } from '../../utils/zod.js';
import { MAX_CSV_ROWS, MAX_REPORT_RANGE_DAYS } from './reports.rules.js';
import {
  attendanceResponseSchema,
  collectionsResponseSchema,
  dashboardResponseSchema,
  gstResponseSchema,
  inactiveMembersResponseSchema,
  membershipsResponseSchema,
  plansResponseSchema,
  profitAndLossResponseSchema,
  trainersResponseSchema,
} from './reports.types.js';
import {
  dashboardQuerySchema,
  inactiveMembersQuerySchema,
  membershipsQuerySchema,
  periodReportQuerySchema,
  rangeReportQuerySchema,
  reportParamsSchema,
} from './reports.validation.js';

const base = '/api/v1/gyms/{gymId}/reports';

const csvMedia: ZodMediaTypeObject = {
  schema: z.string().openapi({
    description:
      'With `format=csv`: UTF-8 CSV (with BOM) as an attachment. Amounts in rupees; text cells ' +
      'starting with = + - @ are prefixed with an apostrophe (formula-injection safe).',
  }),
};

/** 200 with the JSON schema, plus text/csv when the report can be downloaded. */
function ok<T extends z.ZodType>(schema: T, csv: boolean) {
  return {
    200: {
      description: csv ? 'The report (JSON, or CSV with `format=csv`).' : 'The report.',
      content: {
        'application/json': { schema },
        ...(csv ? { 'text/csv': csvMedia } : {}),
      },
    },
    ...errorResponses(400, 401, 403, 404),
  };
}

const COMMON =
  `Live figures, within your branches. Dates are local calendar dates of each record; at most ` +
  `${MAX_REPORT_RANGE_DAYS} days per request. A \`branchId\` outside your scope gives ` +
  '`403 BRANCH_RESTRICTED`. Responses are never cached (`Cache-Control: no-store`).';

export function registerReportsDocs(registry: OpenAPIRegistry): void {
  const routes: RouteConfig[] = [
    {
      method: 'get',
      path: `${base}/dashboard`,
      summary: "Owner dashboard: today's and this month's numbers · permission reports:read",
      description:
        'Collections (net of refunds), expenses, outstanding dues, running / frozen / expiring ' +
        'members, new members and sales, check-ins and PT sessions. ' +
        COMMON,
      request: { params: reportParamsSchema, query: dashboardQuerySchema },
      responses: ok(dashboardResponseSchema, false),
    },
    {
      method: 'get',
      path: `${base}/collections`,
      summary: 'Collections and refunds per period, method and branch · permission reports:read',
      description: `Voided payments are left out. ${COMMON}`,
      request: { params: reportParamsSchema, query: periodReportQuerySchema },
      responses: ok(collectionsResponseSchema, true),
    },
    {
      method: 'get',
      path: `${base}/profit-and-loss`,
      summary: 'Profit and loss (cash basis) · permissions reports:read and payroll:manage',
      description:
        'Income = payments minus refunds (membership and PT); expenses by category, salaries and ' +
        'commission included. Managers do not see payouts to managers and owners ' +
        `(\`payoutsIncluded: BELOW_YOUR_ROLE\`). ${COMMON}`,
      request: { params: reportParamsSchema, query: periodReportQuerySchema },
      responses: ok(profitAndLossResponseSchema, true),
    },
    {
      method: 'get',
      path: `${base}/gst`,
      summary: 'GST collected and paid, per rate and month · permission reports:read',
      description:
        "Output tax from payments minus refunds at the sale's GST rate, split per payment " +
        'exactly as on its receipt; input tax from expenses. The CSV has one row per month and ' +
        `rate. ${COMMON}`,
      request: { params: reportParamsSchema, query: rangeReportQuerySchema },
      responses: ok(gstResponseSchema, true),
    },
    {
      method: 'get',
      path: `${base}/memberships`,
      summary: 'New members, sales, renewals, churn and active members · permission reports:read',
      description:
        'Sales are NEW (first subscription), RENEWAL (starts at most `graceDays` days after the ' +
        'previous one ended) or RETURNING. Ended subscriptions are RENEWED, CHURNED (grace over) or ' +
        `PENDING. ${COMMON}`,
      request: { params: reportParamsSchema, query: membershipsQuerySchema },
      responses: ok(membershipsResponseSchema, true),
    },
    {
      method: 'get',
      path: `${base}/plans`,
      summary: 'Plan mix: plans and PT packages sold, by revenue · permission reports:read',
      description: `Cancelled sales are left out. ${COMMON}`,
      request: { params: reportParamsSchema, query: rangeReportQuerySchema },
      responses: ok(plansResponseSchema, true),
    },
    {
      method: 'get',
      path: `${base}/attendance`,
      summary: 'Visits per period, peak hours and weekdays · permission reports:read',
      description: `Hours are each branch's local time. Voided check-ins are left out. ${COMMON}`,
      request: { params: reportParamsSchema, query: periodReportQuerySchema },
      responses: ok(attendanceResponseSchema, true),
    },
    {
      method: 'get',
      path: `${base}/inactive-members`,
      summary: 'Members with a running membership who stopped coming · permission reports:read',
      description:
        'Not frozen, joined at least `days` ago, no check-in in the last `days` days; longest ' +
        `absent first. The CSV holds up to ${MAX_CSV_ROWS} rows (\`X-Total-Count\` gives the ` +
        'full count). Members at your branches only. Never cached.',
      request: { params: reportParamsSchema, query: inactiveMembersQuerySchema },
      responses: ok(inactiveMembersResponseSchema, true),
    },
    {
      method: 'get',
      path: `${base}/trainers`,
      summary: 'PT sessions, clients and commission per trainer · permission reports:read',
      description:
        "Sessions count at the PT credit's branch. `commissionPaise` is null for trainers whose " +
        `pay you may not see. ${COMMON}`,
      request: { params: reportParamsSchema, query: rangeReportQuerySchema },
      responses: ok(trainersResponseSchema, true),
    },
  ];
  for (const route of routes) {
    registry.registerPath({ ...route, tags: ['Reports'], security: bearerAuth });
  }
}
