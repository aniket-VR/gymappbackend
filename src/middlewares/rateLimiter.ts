import { rateLimit, type Options } from 'express-rate-limit';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { rateLimitStore } from '../config/rate-limit-store.js';
import { TooManyRequestsError } from '../utils/errors.js';

/**
 * Creates a rate limiter that answers with the standard GymConnect error format. Defaults come
 * from RATE_LIMIT_* env vars; pass overrides for stricter per-route limits.
 *
 * `name` keeps each limiter's counters apart in the shared Redis store (REDIS_URL), which every
 * API instance uses. If Redis cannot be reached the request is let through and the error logged:
 * a Redis outage must not take the API down (logins are still slowed by bcrypt).
 */
export function createRateLimiter(name: string, overrides: Partial<Options> = {}) {
  const store = rateLimitStore(name);
  return rateLimit({
    windowMs: env.RATE_LIMIT_WINDOW_MS,
    limit: env.RATE_LIMIT_MAX,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    ...(store ? { store, passOnStoreError: true } : {}),
    logger: {
      error: (error: unknown, message?: string) =>
        logger.warn({ err: error, limiter: name }, message ?? 'Rate limiter error'),
      warn: (error: unknown, message?: string) =>
        logger.warn({ err: error, limiter: name }, message ?? 'Rate limiter warning'),
    },
    handler: (_req, _res, next) => {
      next(new TooManyRequestsError());
    },
    ...overrides,
  });
}
