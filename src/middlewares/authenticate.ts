import type { Request, RequestHandler } from 'express';
import type { PlatformRole } from '../generated/prisma/client.js';
import { verifyAccessToken } from '../modules/auth/auth.tokens.js';
import { findUserById } from '../modules/users/users.repository.js';
import { ForbiddenError, UnauthorizedError } from '../utils/errors.js';

/** Who is calling. Gym-scoped roles are resolved separately per request (Phase 3). */
export interface AuthContext {
  userId: string;
  platformRole: PlatformRole | null;
  emailVerified: boolean;
}

const BEARER = /^Bearer ([A-Za-z0-9._-]+)$/;

/**
 * Requires a valid access token. The user is re-loaded from the database on every request, so
 * suspension, logout-all and password changes take effect immediately rather than when the
 * 15-minute token expires.
 */
export const authenticate: RequestHandler = async (req, _res, next) => {
  const match = BEARER.exec(req.headers.authorization ?? '');
  if (!match?.[1]) {
    throw new UnauthorizedError('Missing or malformed Authorization header', 'UNAUTHORIZED');
  }

  const claims = await verifyAccessToken(match[1]);
  const user = await findUserById(claims.userId);

  // A deleted user, or a token issued before logout-all / a password change.
  if (!user || user.tokenVersion !== claims.tokenVersion) {
    throw new UnauthorizedError('Access token is no longer valid', 'INVALID_TOKEN');
  }
  if (user.status !== 'ACTIVE') {
    throw new ForbiddenError('This account is suspended', 'ACCOUNT_SUSPENDED');
  }

  req.auth = {
    userId: user.id,
    platformRole: user.platformRole,
    emailVerified: user.emailVerifiedAt !== null,
  };
  next();
};

/** Returns the caller's identity. Only call it in handlers mounted behind `authenticate`. */
export function getAuth(req: Request): AuthContext {
  if (!req.auth) {
    // A programming error (route not protected), not a client error, so it surfaces as a 500.
    throw new Error('getAuth() called on a route that is not behind authenticate');
  }
  return req.auth;
}
