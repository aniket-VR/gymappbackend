import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { disconnectDatabase, prisma } from '../../src/config/database.js';
import type { EmailMessage } from '../../src/integrations/mailer.js';
import { hashOpaqueToken } from '../../src/modules/auth/auth.tokens.js';
import {
  captureEmails,
  cookiePair,
  dataOf,
  errorOf,
  PASSWORD,
  refreshCookieHeader,
  registerMobileUser,
  type SessionBody,
  tokenFromEmail,
  WEB_ORIGIN,
} from '../setup/auth-helpers.js';
import { databaseReachable, resetDatabase } from '../setup/db.js';

const app = createApp();

describe.skipIf(!databaseReachable)('auth (real PostgreSQL)', () => {
  let emails: EmailMessage[];

  beforeEach(async () => {
    await resetDatabase();
    emails = captureEmails();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await disconnectDatabase();
  });

  // ----- Registration -------------------------------------------------------------------------

  describe('POST /auth/register', () => {
    it('creates an unprivileged user, stores only a password hash, and emails a verification link', async () => {
      const session = await registerMobileUser(app, { phone: '+919876543210' });

      expect(session.user).toMatchObject({ emailVerified: false, platformRole: null });
      expect(session.refreshToken).toMatch(/^[A-Za-z0-9_-]{43}$/);

      const row = await prisma.user.findUniqueOrThrow({ where: { id: session.user.id } });
      expect(row.passwordHash).toMatch(/^\$2[aby]\$/);
      expect(row.passwordHash).not.toContain(PASSWORD);

      const stored = await prisma.refreshToken.findFirstOrThrow({ where: { userId: row.id } });
      expect(stored.tokenHash).toBe(hashOpaqueToken(session.refreshToken));

      expect(emails).toHaveLength(1);
      expect(emails[0]?.to).toBe(session.email);
    });

    it('treats emails case-insensitively when checking for duplicates', async () => {
      const { email } = await registerMobileUser(app);
      const res = await request(app).post('/api/v1/auth/register').send({
        email: email.toUpperCase(),
        password: PASSWORD,
        fullName: 'X',
        clientType: 'mobile',
      });
      expect(res.status).toBe(409);
      expect(errorOf(res).code).toBe('EMAIL_TAKEN');
    });

    it('rejects a duplicate phone number', async () => {
      await registerMobileUser(app, { phone: '+919876543210' });
      const res = await request(app).post('/api/v1/auth/register').send({
        email: 'other@example.com',
        password: PASSWORD,
        fullName: 'X',
        phone: '+919876543210',
        clientType: 'mobile',
      });
      expect(res.status).toBe(409);
      expect(errorOf(res).code).toBe('PHONE_TAKEN');
    });

    it('refuses a client-supplied platformRole', async () => {
      const res = await request(app).post('/api/v1/auth/register').send({
        email: 'sneaky@example.com',
        password: PASSWORD,
        fullName: 'X',
        clientType: 'mobile',
        platformRole: 'SUPER_ADMIN',
      });
      expect(res.status).toBe(400);
      expect(await prisma.user.count()).toBe(0);
    });
  });

  // ----- Login --------------------------------------------------------------------------------

  describe('POST /auth/login', () => {
    it('signs in with the right password', async () => {
      const { email } = await registerMobileUser(app);
      const res = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: ` ${email.toUpperCase()} `, password: PASSWORD, clientType: 'mobile' });
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect((res.body as SessionBody).data.refreshToken).toBeDefined();
    });

    it('gives the same answer for a wrong password and an unknown email', async () => {
      const { email } = await registerMobileUser(app);
      const wrongPassword = await request(app)
        .post('/api/v1/auth/login')
        .send({ email, password: 'wrong-password', clientType: 'mobile' });
      const unknownEmail = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'nobody@example.com', password: 'wrong-password', clientType: 'mobile' });

      expect(wrongPassword.status).toBe(401);
      expect(unknownEmail.status).toBe(401);
      expect(errorOf(wrongPassword).code).toBe('INVALID_CREDENTIALS');
      expect(errorOf(unknownEmail).code).toBe(errorOf(wrongPassword).code);
      expect(errorOf(unknownEmail).message).toBe(errorOf(wrongPassword).message);
    });

    it('blocks suspended accounts', async () => {
      const { email, user } = await registerMobileUser(app);
      await prisma.user.update({ where: { id: user.id }, data: { status: 'SUSPENDED' } });
      const res = await request(app)
        .post('/api/v1/auth/login')
        .send({ email, password: PASSWORD, clientType: 'mobile' });
      expect(res.status).toBe(403);
      expect(errorOf(res).code).toBe('ACCOUNT_SUSPENDED');
    });
  });

  // ----- Access token enforcement -------------------------------------------------------------

  describe('authenticate middleware', () => {
    it('accepts a valid access token', async () => {
      const { accessToken, user } = await registerMobileUser(app);
      const res = await request(app)
        .get('/api/v1/users/me')
        .set('Authorization', `Bearer ${accessToken}`);
      expect(res.status).toBe(200);
      expect(dataOf(res).id).toBe(user.id);
      expect(dataOf(res)).not.toHaveProperty('passwordHash');
      expect(dataOf(res)).not.toHaveProperty('tokenVersion');
    });

    it.each([
      ['no header', undefined],
      ['wrong scheme', 'Basic abc'],
      ['garbage token', 'Bearer not.a.jwt'],
    ])('rejects %s with 401', async (_label, header) => {
      const req = request(app).get('/api/v1/users/me');
      const res = await (header ? req.set('Authorization', header) : req);
      expect(res.status).toBe(401);
    });

    it('rejects the token of a suspended user immediately', async () => {
      const { accessToken, user } = await registerMobileUser(app);
      await prisma.user.update({ where: { id: user.id }, data: { status: 'SUSPENDED' } });
      const res = await request(app)
        .get('/api/v1/users/me')
        .set('Authorization', `Bearer ${accessToken}`);
      expect(res.status).toBe(403);
    });
  });

  // ----- Refresh-token rotation (mobile) ------------------------------------------------------

  describe('POST /auth/refresh (mobile)', () => {
    it('rotates the refresh token', async () => {
      const first = await registerMobileUser(app);
      const res = await request(app)
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: first.refreshToken });
      expect(res.status).toBe(200);
      const next = (res.body as SessionBody).data;
      expect(next.refreshToken).toBeDefined();
      expect(next.refreshToken).not.toBe(first.refreshToken);

      const old = await prisma.refreshToken.findUniqueOrThrow({
        where: { tokenHash: hashOpaqueToken(first.refreshToken) },
      });
      expect(old.revokedReason).toBe('ROTATED');
      expect(old.replacedById).not.toBeNull();
    });

    it('revokes the session on ANY reuse of a mobile token, even immediately (thief refreshed first)', async () => {
      const victim = await registerMobileUser(app);
      // The thief uses the stolen token first...
      const thief = await request(app)
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: victim.refreshToken });
      expect(thief.status).toBe(200);

      // ...then the real app refreshes with the same token a moment later.
      const real = await request(app)
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: victim.refreshToken });
      expect(real.status).toBe(401);
      expect(errorOf(real).code).toBe('INVALID_REFRESH_TOKEN');

      // The thief's newly issued token is now dead too.
      const thiefToken = (thief.body as SessionBody).data.refreshToken;
      const thiefAgain = await request(app)
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: thiefToken });
      expect(thiefAgain.status).toBe(401);
    });

    it('revokes the whole session family when a rotated token is replayed later (theft)', async () => {
      const first = await registerMobileUser(app);
      const ok = await request(app)
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: first.refreshToken });
      const newest = (ok.body as SessionBody).data.refreshToken;

      // Pretend the rotation happened a minute ago, outside the race window.
      await prisma.refreshToken.update({
        where: { tokenHash: hashOpaqueToken(first.refreshToken) },
        data: { revokedAt: new Date(Date.now() - 60_000) },
      });

      const replay = await request(app)
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: first.refreshToken });
      expect(replay.status).toBe(401);
      expect(errorOf(replay).code).toBe('INVALID_REFRESH_TOKEN');

      const legit = await request(app).post('/api/v1/auth/refresh').send({ refreshToken: newest });
      expect(legit.status).toBe(401);
      const revoked = await prisma.refreshToken.findMany({
        where: { revokedReason: 'REUSE_DETECTED' },
      });
      expect(revoked).toHaveLength(1);
    });

    it('never lets concurrent refreshes fork a session into two live tokens', async () => {
      const first = await registerMobileUser(app);
      const results = await Promise.all(
        [1, 2].map(() =>
          request(app).post('/api/v1/auth/refresh').send({ refreshToken: first.refreshToken }),
        ),
      );
      // One wins. Depending on timing the loser is either a detected race (session kept) or
      // a detected reuse (session revoked, as mobile clients must not refresh concurrently).
      expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
      expect(await prisma.refreshToken.count({ where: { revokedAt: null } })).toBeLessThanOrEqual(
        1,
      );
    });

    it('rejects expired and unknown tokens', async () => {
      const first = await registerMobileUser(app);
      // created_at moves back too: a CHECK constraint requires expires_at > created_at.
      await prisma.refreshToken.updateMany({
        data: {
          createdAt: new Date(Date.now() - 120_000),
          expiresAt: new Date(Date.now() - 60_000),
        },
      });
      const expired = await request(app)
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: first.refreshToken });
      expect(expired.status).toBe(401);

      const unknown = await request(app)
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: 'A'.repeat(43) });
      expect(unknown.status).toBe(401);
    });
  });

  // ----- Web (cookie) sessions ----------------------------------------------------------------

  describe('web sessions (httpOnly cookie)', () => {
    async function webLogin() {
      const { email } = await registerMobileUser(app);
      const res = await request(app)
        .post('/api/v1/auth/login')
        .set('Origin', WEB_ORIGIN)
        .send({ email, password: PASSWORD, clientType: 'web' });
      return { res, email };
    }

    it('sets a hardened cookie and keeps the refresh token out of the body', async () => {
      const { res } = await webLogin();
      expect(res.status).toBe(200);
      expect((res.body as SessionBody).data.refreshToken).toBeUndefined();

      const cookie = refreshCookieHeader(res);
      expect(cookie).toMatch(/HttpOnly/i);
      expect(cookie).toMatch(/SameSite=Strict/i);
      expect(cookie).toMatch(/Path=\/api\/v1\/auth/);
    });

    it('requires an allowed Origin for web logins', async () => {
      const { email } = await registerMobileUser(app);
      for (const origin of [undefined, 'https://evil.example.com']) {
        const req = request(app).post('/api/v1/auth/login');
        if (origin) void req.set('Origin', origin);
        const res = await req.send({ email, password: PASSWORD, clientType: 'web' });
        expect(res.status).toBe(403);
        expect(errorOf(res).code).toBe('UNTRUSTED_ORIGIN');
      }
    });

    it('refreshes from the cookie and rotates it', async () => {
      const { res: login } = await webLogin();
      const res = await request(app)
        .post('/api/v1/auth/refresh')
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', cookiePair(refreshCookieHeader(login)));
      expect(res.status).toBe(200);
      expect(cookiePair(refreshCookieHeader(res))).not.toBe(cookiePair(refreshCookieHeader(login)));
    });

    it('treats two tabs refreshing with the same cookie as a race, not theft', async () => {
      const { res: login } = await webLogin();
      const oldCookie = cookiePair(refreshCookieHeader(login));
      const refresh = (cookie: string) =>
        request(app).post('/api/v1/auth/refresh').set('Origin', WEB_ORIGIN).set('Cookie', cookie);

      const tabA = await refresh(oldCookie);
      const tabB = await refresh(oldCookie);
      expect(tabA.status).toBe(200);
      expect(tabB.status).toBe(401);
      expect(errorOf(tabB).code).toBe('REFRESH_TOKEN_ROTATED');
      // Tab B's response must not wipe the newer cookie that tab A just received.
      expect(refreshCookieHeader(tabB)).toBeUndefined();

      expect((await refresh(cookiePair(refreshCookieHeader(tabA)))).status).toBe(200);
    });

    it('refuses a cookie refresh from a foreign origin (CSRF)', async () => {
      const { res: login } = await webLogin();
      const res = await request(app)
        .post('/api/v1/auth/refresh')
        .set('Origin', 'https://evil.example.com')
        .set('Cookie', cookiePair(refreshCookieHeader(login)));
      expect(res.status).toBe(403);
    });

    it('refuses a web refresh token sent in the body like a mobile one', async () => {
      const { res: login } = await webLogin();
      const token = cookiePair(refreshCookieHeader(login)).split('=')[1];
      const res = await request(app).post('/api/v1/auth/refresh').send({ refreshToken: token });
      expect(res.status).toBe(401);
    });

    it('logout clears the cookie and revokes the session', async () => {
      const { res: login } = await webLogin();
      const cookie = cookiePair(refreshCookieHeader(login));
      const out = await request(app)
        .post('/api/v1/auth/logout')
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', cookie);
      expect(out.status).toBe(204);
      expect(refreshCookieHeader(out)).toMatch(/Expires=Thu, 01 Jan 1970/);

      const again = await request(app)
        .post('/api/v1/auth/refresh')
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', cookie);
      expect(again.status).toBe(401);
    });
  });

  // ----- Logout -------------------------------------------------------------------------------

  describe('logout and logout-all', () => {
    it('logout revokes the token and always answers 204', async () => {
      const s = await registerMobileUser(app);
      expect(
        (await request(app).post('/api/v1/auth/logout').send({ refreshToken: s.refreshToken }))
          .status,
      ).toBe(204);
      expect(
        (await request(app).post('/api/v1/auth/refresh').send({ refreshToken: s.refreshToken }))
          .status,
      ).toBe(401);
      expect(
        (
          await request(app)
            .post('/api/v1/auth/logout')
            .send({ refreshToken: 'B'.repeat(43) })
        ).status,
      ).toBe(204);
    });

    it('logout-all kills every refresh token and every access token immediately', async () => {
      const s = await registerMobileUser(app);
      const second = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: s.email, password: PASSWORD, clientType: 'mobile' });
      const secondRefresh = (second.body as SessionBody).data.refreshToken;

      const res = await request(app)
        .post('/api/v1/auth/logout-all')
        .set('Authorization', `Bearer ${s.accessToken}`);
      expect(res.status).toBe(204);

      expect(
        (await request(app).get('/api/v1/users/me').set('Authorization', `Bearer ${s.accessToken}`))
          .status,
      ).toBe(401);
      expect(
        (await request(app).post('/api/v1/auth/refresh').send({ refreshToken: s.refreshToken }))
          .status,
      ).toBe(401);
      expect(
        (await request(app).post('/api/v1/auth/refresh').send({ refreshToken: secondRefresh }))
          .status,
      ).toBe(401);
    });
  });

  // ----- Passwords ----------------------------------------------------------------------------

  describe('change-password', () => {
    it('rejects a wrong current password with 400 (not 401)', async () => {
      const s = await registerMobileUser(app);
      const res = await request(app)
        .post('/api/v1/auth/change-password')
        .set('Authorization', `Bearer ${s.accessToken}`)
        .send({
          currentPassword: 'wrong-password',
          newPassword: 'a-brand-new-password',
          clientType: 'mobile',
        });
      expect(res.status).toBe(400);
      expect(errorOf(res).code).toBe('INVALID_CURRENT_PASSWORD');
    });

    it('changes the password, signs out other sessions, and returns a new one', async () => {
      const s = await registerMobileUser(app);
      const res = await request(app)
        .post('/api/v1/auth/change-password')
        .set('Authorization', `Bearer ${s.accessToken}`)
        .send({
          currentPassword: PASSWORD,
          newPassword: 'a-brand-new-password',
          clientType: 'mobile',
        });
      expect(res.status).toBe(200);
      const fresh = (res.body as SessionBody).data;

      expect(
        (await request(app).get('/api/v1/users/me').set('Authorization', `Bearer ${s.accessToken}`))
          .status,
      ).toBe(401);
      expect(
        (await request(app).post('/api/v1/auth/refresh').send({ refreshToken: s.refreshToken }))
          .status,
      ).toBe(401);
      expect(
        (
          await request(app)
            .get('/api/v1/users/me')
            .set('Authorization', `Bearer ${fresh.accessToken}`)
        ).status,
      ).toBe(200);

      const oldLogin = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: s.email, password: PASSWORD, clientType: 'mobile' });
      const newLogin = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: s.email, password: 'a-brand-new-password', clientType: 'mobile' });
      expect(oldLogin.status).toBe(401);
      expect(newLogin.status).toBe(200);
    });
  });

  describe('forgot-password and reset-password', () => {
    it('answers 202 for unknown emails without sending anything', async () => {
      const res = await request(app)
        .post('/api/v1/auth/forgot-password')
        .send({ email: 'nobody@example.com' });
      expect(res.status).toBe(202);
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(emails).toHaveLength(0);
    });

    it('resets the password once with the emailed token and signs out everywhere', async () => {
      const s = await registerMobileUser(app);
      emails.length = 0;

      const res = await request(app).post('/api/v1/auth/forgot-password').send({ email: s.email });
      expect(res.status).toBe(202);
      await vi.waitFor(() => expect(emails).toHaveLength(1));
      const token = tokenFromEmail(emails[0]);
      expect(emails[0]?.text).toContain('/reset-password#token=');

      const reset = await request(app)
        .post('/api/v1/auth/reset-password')
        .send({ token, newPassword: 'reset-password-123' });
      expect(reset.status).toBe(204);

      const reuse = await request(app)
        .post('/api/v1/auth/reset-password')
        .send({ token, newPassword: 'another-password-1' });
      expect(reuse.status).toBe(400);
      expect(errorOf(reuse).code).toBe('INVALID_OR_EXPIRED_TOKEN');

      expect(
        (await request(app).post('/api/v1/auth/refresh').send({ refreshToken: s.refreshToken }))
          .status,
      ).toBe(401);
      expect(
        (await request(app).get('/api/v1/users/me').set('Authorization', `Bearer ${s.accessToken}`))
          .status,
      ).toBe(401);

      const login = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: s.email, password: 'reset-password-123', clientType: 'mobile' });
      expect(login.status).toBe(200);
      expect((login.body as SessionBody).data.user.emailVerified).toBe(true);
    });

    it('only the newest reset link works, and expired links fail', async () => {
      const s = await registerMobileUser(app);
      emails.length = 0;
      await request(app).post('/api/v1/auth/forgot-password').send({ email: s.email });
      await vi.waitFor(() => expect(emails).toHaveLength(1));
      await request(app).post('/api/v1/auth/forgot-password').send({ email: s.email });
      await vi.waitFor(() => expect(emails).toHaveLength(2));

      const older = await request(app)
        .post('/api/v1/auth/reset-password')
        .send({ token: tokenFromEmail(emails[0]), newPassword: 'reset-password-123' });
      expect(older.status).toBe(400);

      await prisma.userToken.updateMany({
        data: {
          createdAt: new Date(Date.now() - 120_000),
          expiresAt: new Date(Date.now() - 60_000),
        },
      });
      const expired = await request(app)
        .post('/api/v1/auth/reset-password')
        .send({ token: tokenFromEmail(emails[1]), newPassword: 'reset-password-123' });
      expect(expired.status).toBe(400);
    });
  });

  // ----- Email verification -------------------------------------------------------------------

  describe('email verification', () => {
    it('verifies with the registration email, once', async () => {
      const s = await registerMobileUser(app);
      const token = tokenFromEmail(emails[0]);

      expect((await request(app).post('/api/v1/auth/verify-email').send({ token })).status).toBe(
        204,
      );
      expect((await request(app).post('/api/v1/auth/verify-email').send({ token })).status).toBe(
        400,
      );

      const me = await request(app)
        .get('/api/v1/users/me')
        .set('Authorization', `Bearer ${s.accessToken}`);
      expect(dataOf(me).emailVerified).toBe(true);

      const resend = await request(app)
        .post('/api/v1/auth/resend-verification')
        .set('Authorization', `Bearer ${s.accessToken}`);
      expect(resend.status).toBe(409);
    });

    it('a password-reset token cannot verify an email', async () => {
      const s = await registerMobileUser(app);
      emails.length = 0;
      await request(app).post('/api/v1/auth/forgot-password').send({ email: s.email });
      await vi.waitFor(() => expect(emails).toHaveLength(1));
      const res = await request(app)
        .post('/api/v1/auth/verify-email')
        .send({ token: tokenFromEmail(emails[0]) });
      expect(res.status).toBe(400);
    });
  });
});
