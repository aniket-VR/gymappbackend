import { type RequestHandler, Router } from 'express';
import { env } from '../../config/env.js';
import { authenticate, getAuth } from '../../middlewares/authenticate.js';
import { createRateLimiter } from '../../middlewares/rateLimiter.js';
import { requireGymPermission } from '../../middlewares/requireGymPermission.js';
import { validate } from '../../middlewares/validate.js';
import * as controller from './discovery.controller.js';
import { DISCOVERY_CACHE_SECONDS } from './discovery.rules.js';
import {
  createEnquiryBodySchema,
  listCitiesQuerySchema,
  listingParamsSchema,
  listingSlugParamsSchema,
  saveListingBodySchema,
  searchListingsQuerySchema,
} from './discovery.validation.js';

const publicCache: RequestHandler = (_req, res, next) => {
  res.set('Cache-Control', `public, max-age=${DISCOVERY_CACHE_SECONDS}`);
  next();
};
const noStore: RequestHandler = (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
};

/**
 * Mounted at /discover: public gym discovery. Searching and listing pages need no login (rate
 * limited per IP, cacheable for a minute); sending an enquiry needs a signed-in user with a
 * verified email (rate limited per user).
 */
export const discoveryRouter = Router();

discoveryRouter.use(createRateLimiter('discovery', { limit: env.DISCOVERY_RATE_LIMIT_MAX }));

discoveryRouter.get(
  '/listings',
  publicCache,
  validate({ query: searchListingsQuerySchema }),
  controller.searchListings,
);
discoveryRouter.get(
  '/listings/:slug',
  publicCache,
  validate({ params: listingSlugParamsSchema }),
  controller.getListing,
);
discoveryRouter.get(
  '/cities',
  publicCache,
  validate({ query: listCitiesQuerySchema }),
  controller.listCities,
);
discoveryRouter.post(
  '/listings/:slug/enquiries',
  noStore,
  authenticate,
  createRateLimiter('enquiry', {
    windowMs: 60 * 60 * 1000,
    limit: env.ENQUIRY_RATE_LIMIT_MAX,
    // Per account, not per IP: behind authenticate, so the user id is always known.
    keyGenerator: (req) => `enquiry:${getAuth(req).userId}`,
  }),
  validate({ params: listingSlugParamsSchema, body: createEnquiryBodySchema }),
  controller.createEnquiry,
);

/** Mounted at /gyms/:gymId/branches/:branchId/listing (behind authenticate). */
export const listingRouter = Router({ mergeParams: true });

listingRouter.use(noStore);
listingRouter.get(
  '/',
  requireGymPermission('listings:manage'),
  validate({ params: listingParamsSchema }),
  controller.getBranchListing,
);
listingRouter.put(
  '/',
  requireGymPermission('listings:manage'),
  validate({ params: listingParamsSchema, body: saveListingBodySchema }),
  controller.saveBranchListing,
);
listingRouter.post(
  '/publish',
  requireGymPermission('listings:manage'),
  validate({ params: listingParamsSchema }),
  controller.publishBranchListing,
);
// Allowed on a read-only gym: taking a page down must always be possible.
listingRouter.post(
  '/unpublish',
  requireGymPermission('listings:manage', { allowWhenReadOnly: true }),
  validate({ params: listingParamsSchema }),
  controller.unpublishBranchListing,
);
