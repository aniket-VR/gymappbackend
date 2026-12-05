import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { disconnectDatabase } from '../../src/config/database.js';
import { captureEmails, dataOf, errorOf, registerMobileUser } from '../setup/auth-helpers.js';
import { databaseReachable, resetDatabase } from '../setup/db.js';

const app = createApp();

describe.skipIf(!databaseReachable)('users/me (real PostgreSQL)', () => {
  beforeEach(async () => {
    await resetDatabase();
    captureEmails();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await disconnectDatabase();
  });

  it('updates the name and phone, and can remove the phone', async () => {
    const s = await registerMobileUser(app);
    const auth = `Bearer ${s.accessToken}`;

    const updated = await request(app)
      .patch('/api/v1/users/me')
      .set('Authorization', auth)
      .send({ fullName: '  New Name ', phone: '+919812345678' });
    expect(updated.status).toBe(200);
    expect(dataOf(updated)).toMatchObject({ fullName: 'New Name', phone: '+919812345678' });

    const cleared = await request(app)
      .patch('/api/v1/users/me')
      .set('Authorization', auth)
      .send({ phone: null });
    expect(dataOf(cleared).phone).toBeNull();
  });

  it("rejects another user's phone number", async () => {
    await registerMobileUser(app, { phone: '+919800000001' });
    const s = await registerMobileUser(app);
    const res = await request(app)
      .patch('/api/v1/users/me')
      .set('Authorization', `Bearer ${s.accessToken}`)
      .send({ phone: '+919800000001' });
    expect(res.status).toBe(409);
    expect(errorOf(res).code).toBe('PHONE_TAKEN');
  });

  it.each([
    [{ email: 'new@example.com' }],
    [{ platformRole: 'SUPER_ADMIN' }],
    [{ status: 'ACTIVE' }],
    [{ fullName: 'Ok', id: '019a1b2c-3d4e-7f60-8a9b-0c1d2e3f4a5b' }],
  ])('refuses privileged or unknown field %o', async (body) => {
    const s = await registerMobileUser(app);
    const res = await request(app)
      .patch('/api/v1/users/me')
      .set('Authorization', `Bearer ${s.accessToken}`)
      .send(body);
    expect(res.status).toBe(400);
  });

  it('requires authentication', async () => {
    expect((await request(app).patch('/api/v1/users/me').send({ fullName: 'X' })).status).toBe(401);
  });
});
