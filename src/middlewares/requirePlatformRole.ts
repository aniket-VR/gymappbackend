import type { RequestHandler } from 'express';
import type { PlatformRole } from '../generated/prisma/client.js';
import { ForbiddenError } from '../utils/errors.js';
import { getAuth } from './authenticate.js';

/** Restricts a route to platform administrators. Must run after `authenticate`. */
export function requirePlatformRole(role: PlatformRole): RequestHandler {
  return (req, _res, next) => {
    if (getAuth(req).platformRole !== role) {
      throw new ForbiddenError('Platform administrators only', 'PLATFORM_ADMIN_ONLY');
    }
    next();
  };
}
