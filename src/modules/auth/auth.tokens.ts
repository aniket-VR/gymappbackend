import { createHmac, randomBytes } from 'node:crypto';
import { errors as joseErrors, jwtVerify, SignJWT } from 'jose';
import { env } from '../../config/env.js';
import { UnauthorizedError } from '../../utils/errors.js';

// ---------------------------------------------------------------------------------------------
// Access tokens: short-lived HS256 JWTs sent as `Authorization: Bearer <token>`.
// They carry only the user id and the user's token version. Roles are NOT embedded: they are
// loaded from the database on every request, so a role change or suspension applies immediately.
// ---------------------------------------------------------------------------------------------

const ISSUER = 'gymconnect';
const AUDIENCE = 'gymconnect-api';
const ALGORITHM = 'HS256';
const accessKey = new TextEncoder().encode(env.JWT_ACCESS_SECRET);

export interface AccessTokenClaims {
  userId: string;
  tokenVersion: number;
}

export async function signAccessToken(claims: AccessTokenClaims): Promise<string> {
  return new SignJWT({ ver: claims.tokenVersion })
    .setProtectedHeader({ alg: ALGORITHM, typ: 'JWT' })
    .setSubject(claims.userId)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${env.ACCESS_TOKEN_TTL_SECONDS}s`)
    .sign(accessKey);
}

/** Verifies signature, algorithm, issuer, audience and expiry. Throws UnauthorizedError. */
export async function verifyAccessToken(token: string): Promise<AccessTokenClaims> {
  try {
    const { payload } = await jwtVerify(token, accessKey, {
      issuer: ISSUER,
      audience: AUDIENCE,
      algorithms: [ALGORITHM], // never trust the token's own `alg` header
      requiredClaims: ['sub', 'iat', 'exp'],
    });
    if (typeof payload.sub !== 'string' || !Number.isInteger(payload['ver'])) {
      throw new UnauthorizedError('Invalid access token', 'INVALID_TOKEN');
    }
    return { userId: payload.sub, tokenVersion: payload['ver'] as number };
  } catch (error) {
    if (error instanceof UnauthorizedError) throw error;
    if (error instanceof joseErrors.JWTExpired) {
      throw new UnauthorizedError('Access token has expired', 'TOKEN_EXPIRED');
    }
    throw new UnauthorizedError('Invalid access token', 'INVALID_TOKEN');
  }
}

// ---------------------------------------------------------------------------------------------
// Opaque tokens (refresh tokens and emailed one-time tokens): 256 random bits, base64url.
// Only an HMAC-SHA256 of the token is stored, keyed with JWT_REFRESH_SECRET. A database leak
// therefore yields neither usable tokens nor anything that can be checked offline without the
// key. Rotating JWT_REFRESH_SECRET invalidates every outstanding refresh and one-time token.
// ---------------------------------------------------------------------------------------------

export function generateOpaqueToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashOpaqueToken(token: string): string {
  return createHmac('sha256', env.JWT_REFRESH_SECRET).update(token).digest('hex');
}

/** A syntactically valid opaque token: 32 bytes as unpadded base64url. */
export const OPAQUE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
