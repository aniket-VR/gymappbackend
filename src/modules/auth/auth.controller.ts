import type { Request, RequestHandler, Response } from 'express';
import type { ClientType } from '../../generated/prisma/client.js';
import { getAuth } from '../../middlewares/authenticate.js';
import type { ApiSuccessResponse } from '../../types/api.js';
import { UnauthorizedError } from '../../utils/errors.js';
import {
  assertTrustedOrigin,
  clearRefreshCookie,
  readRefreshCookie,
  setRefreshCookie,
} from './auth.cookies.js';
import * as authService from './auth.service.js';
import { OPAQUE_TOKEN_PATTERN } from './auth.tokens.js';
import type { AuthSessionData, ClientInfo, IssuedSession } from './auth.types.js';
import type {
  ChangePasswordBody,
  ClientTypeInput,
  ForgotPasswordBody,
  LoginBody,
  RefreshTokenBody,
  RegisterBody,
  ResetPasswordBody,
  VerifyEmailBody,
} from './auth.validation.js';

// ----- Helpers --------------------------------------------------------------------------------

function clientInfo(req: Request, clientType: ClientType): ClientInfo {
  return {
    clientType,
    userAgent: req.headers['user-agent']?.slice(0, 512) ?? null,
    // `req.ip` honours TRUST_PROXY, so behind a load balancer it is the real client address.
    ipAddress: req.ip?.slice(0, 45) ?? null,
  };
}

/** Maps the request's clientType to the stored enum. Web requests must come from a dashboard. */
function resolveClientType(req: Request, input: ClientTypeInput): ClientType {
  if (input === 'web') {
    assertTrustedOrigin(req);
    return 'WEB';
  }
  return 'MOBILE';
}

/**
 * Finds the refresh token: mobile sends it in the body, web sends the httpOnly cookie.
 * Returns undefined when neither is present.
 */
function readRefreshToken(
  req: Request,
  body: RefreshTokenBody,
): { token: string; transport: ClientType } | undefined {
  if (body.refreshToken) return { token: body.refreshToken, transport: 'MOBILE' };

  const cookie = readRefreshCookie(req);
  if (!cookie) return undefined;
  assertTrustedOrigin(req);
  // A malformed cookie cannot match any stored hash; reject without a database lookup.
  if (!OPAQUE_TOKEN_PATTERN.test(cookie)) return { token: '', transport: 'WEB' };
  return { token: cookie, transport: 'WEB' };
}

/** Web: refresh token goes into the cookie and is left out of the body. Mobile: body only. */
function sendSession(res: Response, status: number, session: IssuedSession): void {
  const data: AuthSessionData = {
    user: session.user,
    tokenType: 'Bearer',
    accessToken: session.accessToken,
    accessTokenExpiresIn: session.accessTokenExpiresIn,
    refreshTokenExpiresAt: session.refreshTokenExpiresAt.toISOString(),
  };

  if (session.clientType === 'WEB') {
    setRefreshCookie(res, session.refreshToken, session.refreshTokenExpiresAt);
  } else {
    data.refreshToken = session.refreshToken;
  }

  // Responses carrying tokens must never be cached by browsers or proxies.
  res.setHeader('Cache-Control', 'no-store');
  const body: ApiSuccessResponse<AuthSessionData> = { data };
  res.status(status).json(body);
}

// ----- Handlers -------------------------------------------------------------------------------

export const register: RequestHandler = async (req, res) => {
  const body = req.body as RegisterBody;
  const client = clientInfo(req, resolveClientType(req, body.clientType));
  sendSession(res, 201, await authService.register(body, client));
};

export const login: RequestHandler = async (req, res) => {
  const body = req.body as LoginBody;
  const client = clientInfo(req, resolveClientType(req, body.clientType));
  sendSession(res, 200, await authService.login(body.email, body.password, client));
};

export const refresh: RequestHandler = async (req, res) => {
  const found = readRefreshToken(req, req.body as RefreshTokenBody);
  if (!found?.token) {
    if (found) clearRefreshCookie(res);
    throw new UnauthorizedError('Refresh token is invalid or expired', 'INVALID_REFRESH_TOKEN');
  }

  try {
    const { userAgent, ipAddress } = clientInfo(req, found.transport);
    sendSession(
      res,
      200,
      await authService.refresh(found.token, found.transport, {
        userAgent,
        ipAddress,
      }),
    );
  } catch (error) {
    // A dead web session should not keep a useless cookie, except in the rotation race, where
    // the browser already holds the newer cookie set by the concurrent request.
    const isRace = error instanceof UnauthorizedError && error.code === 'REFRESH_TOKEN_ROTATED';
    if (found.transport === 'WEB' && !isRace) clearRefreshCookie(res);
    throw error;
  }
};

export const logout: RequestHandler = async (req, res) => {
  const found = readRefreshToken(req, req.body as RefreshTokenBody);
  if (found?.token) await authService.logout(found.token, found.transport);
  if (found?.transport === 'WEB') clearRefreshCookie(res);
  res.status(204).end();
};

export const logoutAll: RequestHandler = async (req, res) => {
  await authService.logoutAll(getAuth(req).userId);
  if (readRefreshCookie(req)) clearRefreshCookie(res);
  res.status(204).end();
};

export const changePassword: RequestHandler = async (req, res) => {
  const body = req.body as ChangePasswordBody;
  const client = clientInfo(req, resolveClientType(req, body.clientType));
  const session = await authService.changePassword(
    getAuth(req).userId,
    body.currentPassword,
    body.newPassword,
    client,
  );
  sendSession(res, 200, session);
};

export const forgotPassword: RequestHandler = (req, res) => {
  const { email } = req.body as ForgotPasswordBody;

  // Respond before doing any work, so the response time is identical whether or not the email
  // is registered. Failures are logged, never returned.
  void authService.requestPasswordReset(email).catch((error: unknown) => {
    req.log.error({ err: error }, 'Password reset request failed');
  });
  res.status(202).end();
};

export const resetPassword: RequestHandler = async (req, res) => {
  const { token, newPassword } = req.body as ResetPasswordBody;
  await authService.resetPassword(token, newPassword);
  res.status(204).end();
};

export const verifyEmail: RequestHandler = async (req, res) => {
  const { token } = req.body as VerifyEmailBody;
  await authService.verifyEmail(token);
  res.status(204).end();
};

export const resendVerification: RequestHandler = async (req, res) => {
  await authService.resendVerificationEmail(getAuth(req).userId);
  res.status(202).end();
};
