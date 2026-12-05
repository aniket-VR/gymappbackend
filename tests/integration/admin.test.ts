import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { disconnectDatabase, prisma } from '../../src/config/database.js';
import { captureEmails, errorOf } from '../setup/auth-helpers.js';
import { databaseReachable, resetDatabase } from '../setup/db.js';
import { addStaff, createGym, createUser, type TestUser } from '../setup/gym-helpers.js';

const app = createApp();

describe.skipIf(!databaseReachable)('platform admin (real PostgreSQL)', () => {
  let admin: TestUser;
  let owner: TestUser;
  let gymId: string;

  beforeEach(async () => {
    await resetDatabase();
    captureEmails();
    admin = await createUser(app);
    await prisma.user.update({ where: { id: admin.id }, data: { platformRole: 'SUPER_ADMIN' } });
    owner = await createUser(app);
    ({ gymId } = await createGym(app, owner, 'Iron Temple'));
    await createGym(app, owner, 'Muscle Factory');
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await disconnectDatabase();
  });

  it('is closed to gym owners and other users', async () => {
    const res = await request(app).get('/api/v1/admin/gyms').set('Authorization', owner.auth);
    expect(res.status).toBe(403);
    expect(errorOf(res).code).toBe('PLATFORM_ADMIN_ONLY');
  });

  it('lists, searches and paginates gyms', async () => {
    const all = await request(app).get('/api/v1/admin/gyms').set('Authorization', admin.auth);
    expect(all.body).toMatchObject({ meta: { total: 2 } });

    const search = await request(app)
      .get('/api/v1/admin/gyms?q=muscle&pageSize=1')
      .set('Authorization', admin.auth);
    expect(search.body).toMatchObject({
      data: [{ name: 'Muscle Factory' }],
      meta: { total: 1, pageSize: 1 },
    });

    const bad = await request(app)
      .get('/api/v1/admin/gyms?pageSize=1000')
      .set('Authorization', admin.auth);
    expect(bad.status).toBe(400);
  });

  it('suspending a gym blocks all of its staff immediately; re-activating restores access', async () => {
    const trainer = await createUser(app);
    await addStaff(app, owner, gymId, trainer, 'TRAINER');

    const suspend = await request(app)
      .patch(`/api/v1/admin/gyms/${gymId}/status`)
      .set('Authorization', admin.auth)
      .send({ status: 'SUSPENDED' });
    expect(suspend.status).toBe(200);

    for (const user of [owner, trainer]) {
      const res = await request(app).get(`/api/v1/gyms/${gymId}`).set('Authorization', user.auth);
      expect(res.status).toBe(403);
      expect(errorOf(res).code).toBe('GYM_SUSPENDED');
    }
    // Still listed in "my gyms", so the dashboard can explain why.
    const mine = await request(app).get('/api/v1/gyms/mine').set('Authorization', owner.auth);
    const statuses = (mine.body as { data: { gym: { id: string; status: string } }[] }).data
      .filter((entry) => entry.gym.id === gymId)
      .map((entry) => entry.gym.status);
    expect(statuses).toEqual(['SUSPENDED']);

    await request(app)
      .patch(`/api/v1/admin/gyms/${gymId}/status`)
      .set('Authorization', admin.auth)
      .send({ status: 'ACTIVE' });
    expect(
      (await request(app).get(`/api/v1/gyms/${gymId}`).set('Authorization', owner.auth)).status,
    ).toBe(200);
  });

  it('a platform admin has no implicit access to gym data', async () => {
    const res = await request(app)
      .get(`/api/v1/gyms/${gymId}/staff`)
      .set('Authorization', admin.auth);
    expect(res.status).toBe(404);
  });

  it('404s an unknown gym', async () => {
    const res = await request(app)
      .patch('/api/v1/admin/gyms/019a1b2c-3d4e-7f60-8a9b-0c1d2e3f4a5b/status')
      .set('Authorization', admin.auth)
      .send({ status: 'SUSPENDED' });
    expect(res.status).toBe(404);
  });
});
