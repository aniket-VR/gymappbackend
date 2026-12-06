import type { OpenAPIRegistry, RouteConfig } from '@asteasolutions/zod-to-openapi';
import { bearerAuth, type ErrorStatus, errorResponses } from '../../utils/openapi.js';
import { z } from '../../utils/zod.js';
import { myEnquirySchema } from '../leads/leads.types.js';
import { DISCOVERY_CACHE_SECONDS } from './discovery.rules.js';
import { responses } from './discovery.types.js';
import {
  createEnquiryBodySchema,
  listingParamsSchema,
  listingSlugParamsSchema,
  saveListingBodySchema,
  searchListingsQuerySchema,
} from './discovery.validation.js';

const json = <T>(schema: T) => ({ content: { 'application/json': { schema } } });
const listingBase = '/api/v1/gyms/{gymId}/branches/{branchId}/listing';
const PUBLIC =
  `No login. Rate limited per IP; responses may be cached for ${DISCOVERY_CACHE_SECONDS} s. ` +
  'Only published listings of active branches of active gyms are ever visible.';

function route(
  config: Omit<RouteConfig, 'responses'> & {
    ok: { status?: 200 | 201; description: string; schema: z.ZodType };
    errors: ErrorStatus[];
  },
): RouteConfig {
  const { ok, errors, ...rest } = config;
  return {
    ...rest,
    responses: {
      [ok.status ?? 200]: { description: ok.description, ...json(ok.schema) },
      ...errorResponses(...errors),
    },
  };
}

export function registerDiscoveryDocs(registry: OpenAPIRegistry): void {
  const pub = (config: Parameters<typeof route>[0]) =>
    registry.registerPath(
      route({
        ...config,
        tags: ['Discovery'],
        description: `${PUBLIC} ${config.description ?? ''}`.trim(),
      }),
    );
  const gym = (config: Parameters<typeof route>[0]) =>
    registry.registerPath(route({ ...config, tags: ['Listings'], security: bearerAuth }));

  // ----- Public ----------------------------------------------------------------------------------
  pub({
    method: 'get',
    path: '/api/v1/discover/listings',
    summary: 'Search gyms',
    description:
      'By text, city, distance (`lat`, `lng`, `radiusKm`: nearest first), amenities, audience, ' +
      'open now and featured-plan price. Without a location, most recently published first.',
    request: { query: searchListingsQuerySchema },
    ok: { description: 'Listings page.', schema: responses.search },
    errors: [400, 429],
  });
  pub({
    method: 'get',
    path: '/api/v1/discover/listings/{slug}',
    summary: "A gym branch's public page",
    request: { params: listingSlugParamsSchema },
    ok: { description: 'Listing.', schema: responses.publicListing },
    errors: [400, 404, 429],
  });
  pub({
    method: 'get',
    path: '/api/v1/discover/cities',
    summary: 'Cities with listed gyms',
    ok: { description: 'Cities.', schema: responses.cities },
    errors: [429],
  });
  registry.registerPath(
    route({
      method: 'post',
      path: '/api/v1/discover/listings/{slug}/enquiries',
      tags: ['Discovery'],
      security: bearerAuth,
      summary: 'Send an enquiry or ask for a free trial visit',
      description:
        'Signed-in users with a verified email (`403 EMAIL_NOT_VERIFIED`); at most ' +
        '`ENQUIRY_RATE_LIMIT_MAX` an hour per account. One open enquiry per branch ' +
        '(`409 ENQUIRY_ALREADY_OPEN`). `409 ENQUIRIES_PAUSED` when the gym is not taking ' +
        "online enquiries. The email defaults to the account's. The branch's owners and " +
        'managers are notified.',
      request: { params: listingSlugParamsSchema, body: json(createEnquiryBodySchema) },
      ok: {
        status: 201,
        description: 'Enquiry sent.',
        schema: z.object({ data: myEnquirySchema }),
      },
      errors: [400, 401, 403, 404, 409, 429],
    }),
  );

  // ----- Gym side --------------------------------------------------------------------------------
  const MANAGE = 'OWNER, MANAGER (`listings:manage`), within their branches.';
  gym({
    method: 'get',
    path: listingBase,
    summary: "The branch's discovery listing (draft or published)",
    description: `${MANAGE} \`404 LISTING_NOT_FOUND\` until it is first saved.`,
    request: { params: listingParamsSchema },
    ok: { description: 'Listing.', schema: responses.listing },
    errors: [400, 401, 403, 404],
  });
  gym({
    method: 'put',
    path: listingBase,
    summary: "Create or replace the branch's listing",
    description:
      `${MANAGE} Replaces every field, the opening hours and the featured plans. Changes to a ` +
      'published listing are public at once. Featured plans must be ACTIVE and sold at the ' +
      'branch (`400 INVALID_PLAN`); a slug used by any listing gives `409 LISTING_SLUG_TAKEN`.',
    request: { params: listingParamsSchema, body: json(saveListingBodySchema) },
    ok: { description: 'Listing.', schema: responses.listing },
    errors: [400, 401, 403, 404, 409],
  });
  gym({
    method: 'post',
    path: `${listingBase}/publish`,
    summary: 'Publish the listing (make it public)',
    description:
      `${MANAGE} Needs a description (\`400 LISTING_DESCRIPTION_REQUIRED\`) and an active ` +
      'branch (`409 BRANCH_INACTIVE`). Only the listing, the branch address and the featured ' +
      'plans become public; nothing about staff or members ever does.',
    request: { params: listingParamsSchema },
    ok: { description: 'Published listing.', schema: responses.listing },
    errors: [400, 401, 403, 404, 409],
  });
  gym({
    method: 'post',
    path: `${listingBase}/unpublish`,
    summary: 'Take the listing down',
    description: `${MANAGE} Allowed while the gym is read-only.`,
    request: { params: listingParamsSchema },
    ok: { description: 'Unpublished listing.', schema: responses.listing },
    errors: [400, 401, 403, 404],
  });
}
