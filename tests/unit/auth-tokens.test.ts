import { SignJWT } from 'jose';
import { describe, expect, it } from 'vitest';
import {
  generateOpaqueToken,
  hashOpaqueToken,
  OPAQUE_TOKEN_PATTERN,
  signAccessToken,
  verifyAccessToken,
} from '../../src/modules/auth/auth.tokens.js';

const userId = '019a1b2c-3d4e-7f60-8a9b-0c1d2e3f4a5b';
const accessKey = new TextEncoder().encode(process.env['JWT_ACCESS_SECRET']);

function b64url(value: object): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

describe('access tokens', () => {
  it('round-trips the user id and token version', async () => {
    const token = await signAccessToken({ userId, tokenVersion: 3 });
    await expect(verifyAccessToken(token)).resolves.toEqual({ userId, tokenVersion: 3 });
  });

  it('rejects a tampered payload', async () => {
    const [header, , signature] = (await signAccessToken({ userId, tokenVersion: 0 })).split('.');
    const forged = `${header}.${b64url({ sub: 'someone-else', ver: 0 })}.${signature}`;
    await expect(verifyAccessToken(forged)).rejects.toMatchObject({ code: 'INVALID_TOKEN' });
  });

  it('rejects an unsigned token (alg: none)', async () => {
    const now = Math.floor(Date.now() / 1000);
    const unsigned =
      `${b64url({ alg: 'none', typ: 'JWT' })}.` +
      `${b64url({ sub: userId, ver: 0, iss: 'gymconnect', aud: 'gymconnect-api', iat: now, exp: now + 60 })}.`;
    await expect(verifyAccessToken(unsigned)).rejects.toMatchObject({ code: 'INVALID_TOKEN' });
  });

  it('rejects a token signed with a different secret', async () => {
    const token = await new SignJWT({ ver: 0 })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(userId)
      .setIssuer('gymconnect')
      .setAudience('gymconnect-api')
      .setExpirationTime('5m')
      .sign(new TextEncoder().encode('another-secret-another-secret-another-secret'));
    await expect(verifyAccessToken(token)).rejects.toMatchObject({ code: 'INVALID_TOKEN' });
  });

  it('rejects a token for another audience', async () => {
    const token = await new SignJWT({ ver: 0 })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(userId)
      .setIssuer('gymconnect')
      .setAudience('some-other-service')
      .setExpirationTime('5m')
      .sign(accessKey);
    await expect(verifyAccessToken(token)).rejects.toMatchObject({ code: 'INVALID_TOKEN' });
  });

  it('reports expiry with a distinct code', async () => {
    const past = Math.floor(Date.now() / 1000) - 120;
    const token = await new SignJWT({ ver: 0 })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(userId)
      .setIssuer('gymconnect')
      .setAudience('gymconnect-api')
      .setIssuedAt(past - 60)
      .setExpirationTime(past)
      .sign(accessKey);
    await expect(verifyAccessToken(token)).rejects.toMatchObject({ code: 'TOKEN_EXPIRED' });
  });

  it('rejects a token without the version claim', async () => {
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(userId)
      .setIssuer('gymconnect')
      .setAudience('gymconnect-api')
      .setExpirationTime('5m')
      .sign(accessKey);
    await expect(verifyAccessToken(token)).rejects.toMatchObject({ code: 'INVALID_TOKEN' });
  });
});

describe('opaque tokens', () => {
  it('are 256-bit base64url strings and unique', () => {
    const a = generateOpaqueToken();
    const b = generateOpaqueToken();
    expect(a).toMatch(OPAQUE_TOKEN_PATTERN);
    expect(a).not.toBe(b);
  });

  it('hash deterministically to 64 hex chars, never to the token itself', () => {
    const token = generateOpaqueToken();
    expect(hashOpaqueToken(token)).toBe(hashOpaqueToken(token));
    expect(hashOpaqueToken(token)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashOpaqueToken(token)).not.toContain(token);
  });
});
