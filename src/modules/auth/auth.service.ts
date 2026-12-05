import { randomUUID } from 'node:crypto';
import { type Db, prisma } from '../../config/database.js';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import type { ClientType, User, UserTokenPurpose } from '../../generated/prisma/client.js';
import { mailer } from '../../integrations/mailer.js';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
} from '../../utils/errors.js';
import { burnPasswordCheck, hashPassword, verifyPassword } from '../../utils/password.js';
import * as usersRepository from '../users/users.repository.js';
import { toPublicUser } from '../users/users.types.js';
import * as authRepository from './auth.repository.js';
import { generateOpaqueToken, hashOpaqueToken, signAccessToken } from './auth.tokens.js';
import type { ClientInfo, IssuedSession } from './auth.types.js';
import type { RegisterBody } from './auth.validation.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const PASSWORD_RESET_TTL_MS = 30 * 60 * 1000;
const EMAIL_VERIFICATION_TTL_MS = 2 * DAY_MS;

/**
 * Two browser tabs can refresh at the same moment with the same cookie. The second request then
 * presents a token that was rotated milliseconds earlier. For WEB tokens, inside this window that
 * is treated as a harmless race (401, the browser retries with the newer cookie) rather than as
 * theft. MOBILE clients must serialise their own refreshes, so for them any reuse revokes the
 * family: otherwise a thief who refreshed first could keep the session.
 */
const ROTATION_GRACE_MS = 30_000;

const invalidCredentials = () =>
  new UnauthorizedError('Email or password is incorrect', 'INVALID_CREDENTIALS');
const invalidRefreshToken = () =>
  new UnauthorizedError('Refresh token is invalid or expired', 'INVALID_REFRESH_TOKEN');
const accountSuspended = () => new ForbiddenError('This account is suspended', 'ACCOUNT_SUSPENDED');

// ----- Sessions -------------------------------------------------------------------------------

/** Creates a refresh token (new family unless one is given) and a matching access token. */
async function issueSession(
  user: User,
  client: ClientInfo,
  db: Db,
  familyId: string = randomUUID(),
): Promise<IssuedSession & { refreshTokenId: string }> {
  const refreshToken = generateOpaqueToken();
  const refreshTokenExpiresAt = new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * DAY_MS);

  const row = await authRepository.createRefreshToken(
    {
      userId: user.id,
      familyId,
      tokenHash: hashOpaqueToken(refreshToken),
      clientType: client.clientType,
      expiresAt: refreshTokenExpiresAt,
      userAgent: client.userAgent,
      ipAddress: client.ipAddress,
    },
    db,
  );

  return {
    user: toPublicUser(user),
    accessToken: await signAccessToken({
      userId: user.id,
      tokenVersion: user.tokenVersion,
    }),
    accessTokenExpiresIn: env.ACCESS_TOKEN_TTL_SECONDS,
    refreshToken,
    refreshTokenExpiresAt,
    clientType: client.clientType,
    refreshTokenId: row.id,
  };
}

function withoutId({ refreshTokenId: _, ...session }: IssuedSession & { refreshTokenId: string }) {
  return session;
}

export async function register(input: RegisterBody, client: ClientInfo): Promise<IssuedSession> {
  // Friendly errors for the common case. A concurrent duplicate still hits the unique index and
  // becomes a generic 409 in the error handler.
  if (await usersRepository.findUserByEmail(input.email)) {
    throw new ConflictError('An account with this email already exists', 'EMAIL_TAKEN');
  }
  if (input.phone && (await usersRepository.findUserByPhone(input.phone))) {
    throw new ConflictError('An account with this phone number already exists', 'PHONE_TAKEN');
  }

  const passwordHash = await hashPassword(input.password);

  const { session, verificationToken } = await prisma.$transaction(async (tx) => {
    const user = await usersRepository.createUser(
      {
        email: input.email,
        phone: input.phone ?? null,
        fullName: input.fullName,
        passwordHash,
        lastLoginAt: new Date(),
      },
      tx,
    );
    const verificationToken = await createUserToken(user.id, 'EMAIL_VERIFICATION', tx);
    return {
      session: await issueSession(user, client, tx),
      verificationToken,
    };
  });

  sendVerificationEmail(session.user.email, verificationToken);
  return withoutId(session);
}

export async function login(
  email: string,
  password: string,
  client: ClientInfo,
): Promise<IssuedSession> {
  const user = await usersRepository.findUserByEmail(email);
  if (!user) {
    await burnPasswordCheck(password);
    throw invalidCredentials();
  }
  if (!(await verifyPassword(password, user.passwordHash))) throw invalidCredentials();
  if (user.status !== 'ACTIVE') throw accountSuspended();

  const session = await prisma.$transaction(async (tx) => {
    const updated = await usersRepository.updateUser(user.id, { lastLoginAt: new Date() }, tx);
    return issueSession(updated, client, tx);
  });
  return withoutId(session);
}

/**
 * Exchanges a refresh token for a new access token and a new refresh token (rotation).
 * Presenting an already-rotated token outside the grace window means the token was copied:
 * the whole family is revoked, logging out both the attacker and the real user.
 */
export async function refresh(
  refreshToken: string,
  transport: ClientType,
  client: Omit<ClientInfo, 'clientType'>,
): Promise<IssuedSession> {
  const stored = await authRepository.findRefreshTokenByHash(hashOpaqueToken(refreshToken));

  // A web token must arrive in the cookie and a mobile token in the body.
  if (!stored || stored.clientType !== transport) throw invalidRefreshToken();

  if (stored.revokedAt) {
    if (stored.revokedReason === 'ROTATED') {
      const withinGrace = Date.now() - stored.revokedAt.getTime() <= ROTATION_GRACE_MS;
      if (stored.clientType === 'WEB' && withinGrace) {
        throw new UnauthorizedError(
          'Refresh token was just rotated by a concurrent request; retry with the new token',
          'REFRESH_TOKEN_ROTATED',
        );
      }
      await authRepository.revokeRefreshTokenFamily(stored.familyId, 'REUSE_DETECTED');
      logger.warn(
        { userId: stored.userId, familyId: stored.familyId },
        'Refresh token reuse detected; session family revoked',
      );
    }
    throw invalidRefreshToken();
  }

  if (stored.expiresAt <= new Date()) throw invalidRefreshToken();
  if (stored.user.status !== 'ACTIVE') throw accountSuspended();

  const session = await prisma.$transaction(async (tx) => {
    const next = await issueSession(
      stored.user,
      { ...client, clientType: stored.clientType },
      tx,
      stored.familyId,
    );
    if (!(await authRepository.markRefreshTokenRotated(stored.id, next.refreshTokenId, tx))) {
      // Another request rotated it between our read and this update. Roll back the new token.
      throw new UnauthorizedError(
        'Refresh token was just rotated by a concurrent request; retry with the new token',
        'REFRESH_TOKEN_ROTATED',
      );
    }
    return next;
  });
  return withoutId(session);
}

/** Ends one session (the whole rotation family of the given token). Never reveals validity. */
export async function logout(refreshToken: string, transport: ClientType): Promise<void> {
  const stored = await authRepository.findRefreshTokenByHash(hashOpaqueToken(refreshToken));
  if (stored && stored.clientType === transport) {
    await authRepository.revokeRefreshTokenFamily(stored.familyId, 'LOGOUT');
  }
}

/** Ends every session of the user and invalidates all their access tokens immediately. */
export async function logoutAll(userId: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await authRepository.revokeAllRefreshTokensForUser(userId, 'LOGOUT_ALL', tx);
    await usersRepository.incrementTokenVersion(userId, tx);
  });
}

// ----- Passwords ------------------------------------------------------------------------------

/**
 * Changes the password, signs out every other device, and returns a fresh session for the
 * device that made the change.
 */
export async function changePassword(
  userId: string,
  currentPassword: string,
  newPassword: string,
  client: ClientInfo,
): Promise<IssuedSession> {
  const user = await usersRepository.findUserById(userId);
  if (!user) throw new NotFoundError('User not found');

  if (!(await verifyPassword(currentPassword, user.passwordHash))) {
    // 400, not 401: a 401 would make clients think their session expired.
    throw new BadRequestError('Current password is incorrect', 'INVALID_CURRENT_PASSWORD');
  }

  const passwordHash = await hashPassword(newPassword);

  const session = await prisma.$transaction(async (tx) => {
    await authRepository.revokeAllRefreshTokensForUser(userId, 'PASSWORD_CHANGED', tx);
    const updated = await usersRepository.updateUser(
      userId,
      { passwordHash, tokenVersion: { increment: 1 } },
      tx,
    );
    return issueSession(updated, client, tx);
  });
  return withoutId(session);
}

/**
 * Emails a reset link if the address belongs to an active account. Callers must respond the same
 * way whether or not it does, so the endpoint cannot be used to discover registered emails.
 */
export async function requestPasswordReset(email: string): Promise<void> {
  const user = await usersRepository.findUserByEmail(email);
  if (!user || user.status !== 'ACTIVE') return;

  const token = await prisma.$transaction(async (tx) => {
    await authRepository.deleteUnusedUserTokens(user.id, 'PASSWORD_RESET', tx);
    return createUserToken(user.id, 'PASSWORD_RESET', tx);
  });

  // The token travels in the URL fragment (#), which browsers never send to servers or put in
  // Referer headers, so it cannot leak through access logs.
  await mailer.send({
    to: user.email,
    subject: 'Reset your GymConnect password',
    text:
      `Someone asked to reset the password for your GymConnect account.\n\n` +
      `Open this link within 30 minutes to choose a new password:\n` +
      `${env.APP_WEB_URL}/reset-password#token=${token}\n\n` +
      `If this was not you, ignore this email; your password stays the same.`,
  });
}

/** Sets a new password from an emailed token, then signs out every device. */
export async function resetPassword(token: string, newPassword: string): Promise<void> {
  const passwordHash = await hashPassword(newPassword);

  await prisma.$transaction(async (tx) => {
    const userId = await authRepository.consumeUserToken(
      hashOpaqueToken(token),
      'PASSWORD_RESET',
      tx,
    );
    if (!userId) {
      throw new BadRequestError('Reset link is invalid or has expired', 'INVALID_OR_EXPIRED_TOKEN');
    }

    const user = await usersRepository.findUserById(userId, tx);
    await usersRepository.updateUser(
      userId,
      {
        passwordHash,
        tokenVersion: { increment: 1 },
        // Receiving the email proves the user controls the address.
        ...(user?.emailVerifiedAt ? {} : { emailVerifiedAt: new Date() }),
      },
      tx,
    );
    await authRepository.revokeAllRefreshTokensForUser(userId, 'PASSWORD_RESET', tx);
  });
}

// ----- Email verification ---------------------------------------------------------------------

export async function verifyEmail(token: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const userId = await authRepository.consumeUserToken(
      hashOpaqueToken(token),
      'EMAIL_VERIFICATION',
      tx,
    );
    if (!userId) {
      throw new BadRequestError(
        'Verification link is invalid or has expired',
        'INVALID_OR_EXPIRED_TOKEN',
      );
    }
    await tx.user.updateMany({
      where: { id: userId, emailVerifiedAt: null },
      data: { emailVerifiedAt: new Date() },
    });
  });
}

export async function resendVerificationEmail(userId: string): Promise<void> {
  const user = await usersRepository.findUserById(userId);
  if (!user) throw new NotFoundError('User not found');
  if (user.emailVerifiedAt) {
    throw new ConflictError('Email address is already verified', 'EMAIL_ALREADY_VERIFIED');
  }

  const token = await prisma.$transaction(async (tx) => {
    await authRepository.deleteUnusedUserTokens(userId, 'EMAIL_VERIFICATION', tx);
    return createUserToken(userId, 'EMAIL_VERIFICATION', tx);
  });
  sendVerificationEmail(user.email, token);
}

// ----- Helpers --------------------------------------------------------------------------------

async function createUserToken(userId: string, purpose: UserTokenPurpose, db: Db) {
  const token = generateOpaqueToken();
  const ttl = purpose === 'PASSWORD_RESET' ? PASSWORD_RESET_TTL_MS : EMAIL_VERIFICATION_TTL_MS;
  await authRepository.createUserToken(
    {
      userId,
      purpose,
      tokenHash: hashOpaqueToken(token),
      expiresAt: new Date(Date.now() + ttl),
    },
    db,
  );
  return token;
}

/** Fire-and-forget: a mail failure must not fail registration, and is logged instead. */
function sendVerificationEmail(email: string, token: string): void {
  mailer
    .send({
      to: email,
      subject: 'Verify your GymConnect email address',
      text:
        `Welcome to GymConnect!\n\nConfirm your email address by opening this link ` +
        `within 48 hours:\n${env.APP_WEB_URL}/verify-email#token=${token}`,
    })
    .catch((error: unknown) => {
      logger.error({ err: error }, 'Failed to send verification email');
    });
}
