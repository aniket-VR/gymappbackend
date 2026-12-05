import { type Db, prisma } from '../../config/database.js';
import type {
  ClientType,
  RefreshToken,
  RefreshTokenRevokeReason,
  User,
  UserToken,
  UserTokenPurpose,
} from '../../generated/prisma/client.js';

// ----- Refresh tokens -------------------------------------------------------------------------

export interface NewRefreshToken {
  userId: string;
  familyId: string;
  tokenHash: string;
  clientType: ClientType;
  expiresAt: Date;
  userAgent: string | null;
  ipAddress: string | null;
}

export function createRefreshToken(data: NewRefreshToken, db: Db = prisma): Promise<RefreshToken> {
  return db.refreshToken.create({ data });
}

export function findRefreshTokenByHash(
  tokenHash: string,
  db: Db = prisma,
): Promise<(RefreshToken & { user: User }) | null> {
  return db.refreshToken.findUnique({
    where: { tokenHash },
    include: { user: true },
  });
}

/**
 * Marks one token as rotated, but only if it is still active. Returns false when another request
 * rotated or revoked it first: the conditional UPDATE makes concurrent refreshes safe.
 */
export async function markRefreshTokenRotated(
  id: string,
  replacedById: string,
  db: Db = prisma,
): Promise<boolean> {
  const { count } = await db.refreshToken.updateMany({
    where: { id, revokedAt: null },
    data: { revokedAt: new Date(), revokedReason: 'ROTATED', replacedById },
  });
  return count === 1;
}

export async function revokeRefreshTokenFamily(
  familyId: string,
  reason: RefreshTokenRevokeReason,
  db: Db = prisma,
): Promise<void> {
  await db.refreshToken.updateMany({
    where: { familyId, revokedAt: null },
    data: { revokedAt: new Date(), revokedReason: reason },
  });
}

export async function revokeAllRefreshTokensForUser(
  userId: string,
  reason: RefreshTokenRevokeReason,
  db: Db = prisma,
): Promise<void> {
  await db.refreshToken.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date(), revokedReason: reason },
  });
}

// ----- One-time user tokens (email verification, password reset) ------------------------------

export function createUserToken(
  data: {
    userId: string;
    purpose: UserTokenPurpose;
    tokenHash: string;
    expiresAt: Date;
  },
  db: Db = prisma,
): Promise<UserToken> {
  return db.userToken.create({ data });
}

/** Removes the user's unused tokens of one purpose, so only the newest emailed link works. */
export async function deleteUnusedUserTokens(
  userId: string,
  purpose: UserTokenPurpose,
  db: Db = prisma,
): Promise<void> {
  await db.userToken.deleteMany({ where: { userId, purpose, usedAt: null } });
}

/**
 * Atomically consumes a valid (unused, unexpired) token. Returns the owning user id, or null when
 * the token is unknown, expired, already used, or for a different purpose.
 */
export async function consumeUserToken(
  tokenHash: string,
  purpose: UserTokenPurpose,
  db: Db = prisma,
): Promise<string | null> {
  const now = new Date();
  const token = await db.userToken.findUnique({ where: { tokenHash } });
  if (!token || token.purpose !== purpose || token.usedAt || token.expiresAt <= now) return null;

  const { count } = await db.userToken.updateMany({
    where: { id: token.id, usedAt: null },
    data: { usedAt: now },
  });
  return count === 1 ? token.userId : null;
}
