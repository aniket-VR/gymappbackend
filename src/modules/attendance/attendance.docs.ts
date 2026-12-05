import type { OpenAPIRegistry, RouteConfig } from '@asteasolutions/zod-to-openapi';
import { bearerAuth, errorResponses } from '../../utils/openapi.js';
import { z } from '../../utils/zod.js';
import {
  checkInCodeResponseSchema,
  checkInListResponseSchema,
  checkInResponseSchema,
  eligibilityResponseSchema,
  myCheckInListResponseSchema,
  selfCheckInResponseSchema,
} from './attendance.types.js';
import {
  checkInBodySchema,
  checkInParamsSchema,
  codeQuerySchema,
  eligibilityQuerySchema,
  listCheckInsQuerySchema,
  listMyCheckInsQuerySchema,
  MAX_LIST_RANGE_DAYS,
  selfCheckInBodySchema,
  voidCheckInBodySchema,
} from './attendance.validation.js';
import { MAX_AGE_SECONDS, WINDOW_SECONDS } from './check-in-codes.js';

const json = <T>(schema: T) => ({ content: { 'application/json': { schema } } });
const gymParams = z.object({ gymId: z.uuid() });
const base = '/api/v1/gyms/{gymId}/check-ins';

const RULES =
  'A member may check in once a day (`409 ALREADY_CHECKED_IN`) with a running subscription. ' +
  'Refusals answer `409` with the reason as the code: `MEMBER_ARCHIVED`, `NO_MEMBERSHIP`, ' +
  '`MEMBERSHIP_UPCOMING`, `MEMBERSHIP_EXPIRED`, `MEMBERSHIP_FROZEN`, `BRANCH_NOT_INCLUDED` ' +
  "(the plan's branch limit when sold), `SESSION_LIMIT_REACHED` (every live check-in counts " +
  'against the subscription). `details[0].canOverride` says whether the caller may override.';

export function registerAttendanceDocs(registry: OpenAPIRegistry): void {
  const staff: RouteConfig[] = [
    {
      method: 'post',
      path: base,
      summary: 'Check a member in at the desk · permission attendance:write',
      description:
        `${RULES} With \`overrideReason\`, OWNER/MANAGER (attendance:manage) let the member in ` +
        'anyway (`403 OVERRIDE_NOT_ALLOWED` for others); the refusal and reason are recorded. ' +
        'An archived member cannot be overridden.',
      request: { params: gymParams, body: json(checkInBodySchema) },
      responses: {
        201: { description: 'Checked in.', ...json(checkInResponseSchema) },
        ...errorResponses(400, 401, 403, 404, 409),
      },
    },
    {
      method: 'get',
      path: `${base}/eligibility`,
      summary: 'Whether a member may check in now · permission attendance:write',
      description: 'For the desk screen: the decision, the membership, visits used and left.',
      request: { params: gymParams, query: eligibilityQuerySchema },
      responses: {
        200: { description: 'Eligibility.', ...json(eligibilityResponseSchema) },
        ...errorResponses(400, 401, 403, 404),
      },
    },
    {
      method: 'get',
      path: `${base}/code`,
      summary: "The branch's current self check-in QR code · permission attendance:write",
      description:
        `For a screen at the branch. The code changes every ${WINDOW_SECONDS} s and is accepted ` +
        `for at most ${MAX_AGE_SECONDS} s; fetch a new one at \`refreshAt\`. Members scan it ` +
        'and send it to `POST /api/v1/users/me/check-ins`.',
      request: { params: gymParams, query: codeQuerySchema },
      responses: {
        200: { description: 'Code.', ...json(checkInCodeResponseSchema) },
        ...errorResponses(400, 401, 403, 404, 409),
      },
    },
    {
      method: 'get',
      path: base,
      summary: 'List check-ins · permission attendance:read',
      description:
        "Newest first, at the caller's branches. Filter by branch, member and visit dates " +
        `(at most ${MAX_LIST_RANGE_DAYS} days).`,
      request: { params: gymParams, query: listCheckInsQuerySchema },
      responses: {
        200: { description: 'Check-ins page.', ...json(checkInListResponseSchema) },
        ...errorResponses(400, 401, 403, 404),
      },
    },
    {
      method: 'get',
      path: `${base}/{checkInId}`,
      summary: 'Get a check-in · permission attendance:read',
      request: { params: checkInParamsSchema },
      responses: {
        200: { description: 'Check-in.', ...json(checkInResponseSchema) },
        ...errorResponses(400, 401, 403, 404),
      },
    },
    {
      method: 'post',
      path: `${base}/{checkInId}/void`,
      summary: 'Void a check-in made by mistake · permission attendance:manage',
      description:
        'It stays for history, no longer counts against the session limit, and the member may ' +
        'check in again that day. `409 CHECK_IN_ALREADY_VOIDED`.',
      request: { params: checkInParamsSchema, body: json(voidCheckInBodySchema) },
      responses: {
        200: { description: 'Voided.', ...json(checkInResponseSchema) },
        ...errorResponses(400, 401, 403, 404, 409),
      },
    },
  ];

  const memberApp: RouteConfig[] = [
    {
      method: 'post',
      path: '/api/v1/users/me/check-ins',
      summary: 'Self check-in with the QR code shown at the branch · signed-in user',
      description:
        `\`400 INVALID_CHECK_IN_CODE\` when the code is forged or older than ${MAX_AGE_SECONDS} ` +
        "s. The member is the caller's own record at the code's gym (`404 NOT_A_MEMBER`). " +
        `${RULES} No overrides here: \`canOverride\` is always false.`,
      request: { body: json(selfCheckInBodySchema) },
      responses: {
        201: { description: 'Checked in.', ...json(selfCheckInResponseSchema) },
        ...errorResponses(400, 401, 403, 404, 409),
      },
    },
    {
      method: 'get',
      path: '/api/v1/users/me/check-ins',
      summary: 'My visits, newest first · signed-in user',
      request: { query: listMyCheckInsQuerySchema },
      responses: {
        200: { description: 'Visits page.', ...json(myCheckInListResponseSchema) },
        ...errorResponses(400, 401),
      },
    },
  ];

  const tagged: [RouteConfig[], string][] = [
    [staff, 'Attendance'],
    [memberApp, 'Member app'],
  ];
  for (const [routes, tag] of tagged) {
    for (const route of routes) {
      registry.registerPath({ ...route, tags: [tag], security: bearerAuth });
    }
  }
}
