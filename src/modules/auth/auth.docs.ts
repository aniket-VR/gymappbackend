import type { OpenAPIRegistry, RouteConfig } from '@asteasolutions/zod-to-openapi';
import { bearerAuth, errorResponses } from '../../utils/openapi.js';
import { REFRESH_COOKIE_NAME } from './auth.cookies.js';
import { authSessionResponseSchema } from './auth.types.js';
import {
  changePasswordBodySchema,
  forgotPasswordBodySchema,
  loginBodySchema,
  refreshTokenBodySchema,
  registerBodySchema,
  resetPasswordBodySchema,
  verifyEmailBodySchema,
} from './auth.validation.js';

const json = <T>(schema: T) => ({
  content: { 'application/json': { schema } },
});

const sessionResponse = (description: string) => ({
  description:
    `${description} Web clients also receive \`Set-Cookie: ${REFRESH_COOKIE_NAME}=...\` ` +
    '(httpOnly, SameSite=Strict, Path=/api/v1/auth).',
  ...json(authSessionResponseSchema),
});

const refreshCookie = [{ refreshCookie: [] }];

export function registerAuthDocs(registry: OpenAPIRegistry): void {
  registry.registerComponent('securitySchemes', 'refreshCookie', {
    type: 'apiKey',
    in: 'cookie',
    name: REFRESH_COOKIE_NAME,
    description: 'Web dashboards only. Set by login/register/refresh; sent automatically.',
  });

  const routes: RouteConfig[] = [
    {
      method: 'post',
      path: '/api/v1/auth/register',
      summary: 'Create an account',
      description:
        'Creates a user and signs them in. A verification email is sent. The new account has no ' +
        'gym roles; those are granted by creating or joining a gym.',
      request: { body: json(registerBodySchema) },
      responses: {
        201: sessionResponse('Account created and signed in.'),
        ...errorResponses(400, 403, 409, 429),
      },
    },
    {
      method: 'post',
      path: '/api/v1/auth/login',
      summary: 'Sign in with email and password',
      description:
        'Returns `401 INVALID_CREDENTIALS` for both an unknown email and a wrong password.',
      request: { body: json(loginBodySchema) },
      responses: {
        200: sessionResponse('Signed in.'),
        ...errorResponses(400, 401, 403, 429),
      },
    },
    {
      method: 'post',
      path: '/api/v1/auth/refresh',
      summary: 'Get a new access token',
      description:
        'Mobile: send `refreshToken` in the body. Web: send no body; the cookie is used and the ' +
        'request must carry an allowed `Origin`. The refresh token is rotated on every call: ' +
        'store the new one. Presenting an already-used refresh token signs out that session on ' +
        'every device (theft protection), so mobile clients must never run two refreshes at ' +
        'once. Web only: `401 REFRESH_TOKEN_ROTATED` means another tab just rotated the cookie; ' +
        'retry once.',
      security: refreshCookie,
      request: { body: { ...json(refreshTokenBodySchema), required: false } },
      responses: {
        200: sessionResponse('New tokens issued.'),
        ...errorResponses(400, 401, 403, 429),
      },
    },
    {
      method: 'post',
      path: '/api/v1/auth/logout',
      summary: 'Sign out this device',
      description: 'Revokes the refresh token (body or cookie). Always responds 204.',
      security: refreshCookie,
      request: { body: { ...json(refreshTokenBodySchema), required: false } },
      responses: {
        204: { description: 'Signed out.' },
        ...errorResponses(400, 403),
      },
    },
    {
      method: 'post',
      path: '/api/v1/auth/logout-all',
      summary: 'Sign out every device',
      description: 'Revokes all refresh tokens and invalidates all access tokens immediately.',
      security: bearerAuth,
      responses: {
        204: { description: 'All sessions ended.' },
        ...errorResponses(401, 403),
      },
    },
    {
      method: 'post',
      path: '/api/v1/auth/change-password',
      summary: 'Change password',
      description:
        'Signs out every other device and returns a fresh session for this one. ' +
        'Wrong current password: `400 INVALID_CURRENT_PASSWORD`.',
      security: bearerAuth,
      request: { body: json(changePasswordBodySchema) },
      responses: {
        200: sessionResponse('Password changed.'),
        ...errorResponses(400, 401, 403, 429),
      },
    },
    {
      method: 'post',
      path: '/api/v1/auth/forgot-password',
      summary: 'Request a password-reset email',
      description:
        'Always responds 202, whether or not the email is registered. The emailed link is valid ' +
        'for 30 minutes and carries the token in the URL fragment: `/reset-password#token=...`.',
      request: { body: json(forgotPasswordBodySchema) },
      responses: {
        202: { description: 'Accepted.' },
        ...errorResponses(400, 429),
      },
    },
    {
      method: 'post',
      path: '/api/v1/auth/reset-password',
      summary: 'Set a new password with an emailed token',
      description: 'Signs out every device. Invalid, used or expired token: `400`.',
      request: { body: json(resetPasswordBodySchema) },
      responses: {
        204: { description: 'Password reset.' },
        ...errorResponses(400, 429),
      },
    },
    {
      method: 'post',
      path: '/api/v1/auth/verify-email',
      summary: 'Confirm an email address with an emailed token',
      request: { body: json(verifyEmailBodySchema) },
      responses: {
        204: { description: 'Email verified.' },
        ...errorResponses(400, 429),
      },
    },
    {
      method: 'post',
      path: '/api/v1/auth/resend-verification',
      summary: 'Send a new verification email',
      security: bearerAuth,
      responses: {
        202: { description: 'Email queued.' },
        ...errorResponses(401, 403, 409, 429),
      },
    },
  ];

  for (const route of routes) registry.registerPath({ ...route, tags: ['Auth'] });
}
