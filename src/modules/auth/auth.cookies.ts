import type { CookieOptions, Request, Response } from 'express';
import { env } from '../../config/env.js';
import { ForbiddenError } from '../../utils/errors.js';

/**
 * The web dashboards keep their refresh token in an httpOnly cookie that page JavaScript cannot
 * read (limits the damage of an XSS bug). It is only ever sent to /api/v1/auth.
 *
 * CSRF protection for cookie-authenticated requests has two layers:
 *   1. SameSite=Strict: browsers do not attach the cookie to cross-site requests.
 *   2. assertTrustedOrigin(): the Origin header must be one of FRONTEND_ORIGINS.
 */
export const REFRESH_COOKIE_NAME = 'gc_refresh';
const REFRESH_COOKIE_PATH = '/api/v1/auth';

function baseCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    // Secure is required in production. Browsers also accept Secure cookies on
    // http://localhost, but not every one does, so development stays on plain HTTP.
    secure: env.isProduction,
    sameSite: 'strict',
    path: REFRESH_COOKIE_PATH,
  };
}

export function setRefreshCookie(res: Response, token: string, expiresAt: Date): void {
  res.cookie(REFRESH_COOKIE_NAME, token, {
    ...baseCookieOptions(),
    expires: expiresAt,
  });
}

export function clearRefreshCookie(res: Response): void {
  res.clearCookie(REFRESH_COOKIE_NAME, baseCookieOptions());
}

export function readRefreshCookie(req: Request): string | undefined {
  const cookies = req.cookies as Record<string, unknown> | undefined;
  const value = cookies?.[REFRESH_COOKIE_NAME];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

const trustedOrigins = new Set(env.FRONTEND_ORIGINS);

/** Requests that set or use the refresh cookie must come from one of the dashboards. */
export function assertTrustedOrigin(req: Request): void {
  const origin = req.headers.origin;
  if (!origin || !trustedOrigins.has(origin)) {
    throw new ForbiddenError(
      'Web sessions must be used from an allowed frontend origin',
      'UNTRUSTED_ORIGIN',
    );
  }
}
