import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { disconnectDatabase, prisma } from '../../src/config/database.js';
import { captureEmails, dataOf, errorOf, registerMobileUser } from '../setup/auth-helpers.js';
import { MAX_GYMS_PER_USER } from '../../src/modules/gyms/gyms.service.js';
import { databaseReachable, resetDatabase } from '../setup/db.js';
import {
  addBranch,
  addStaff,
  branchInput,
  createGym,
  createUser,
  type TestUser,
} from '../setup/gym-helpers.js';

const app = createApp();

describe.skipIf(!databaseReachable)('gyms and branches (real PostgreSQL)', () => {
  let owner: TestUser;

  beforeEach(async () => {
    await resetDatabase();
    captureEmails();
    owner = await createUser(app);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await disconnectDatabase();
  });

  // ----- Gyms ---------------------------------------------------------------------------------

  describe('POST /gyms', () => {
    it('creates the gym, its first branch and makes the caller OWNER', async () => {
      const res = await request(app)
        .post('/api/v1/gyms')
        .set('Authorization', owner.auth)
        .send({ name: 'Iron Temple, Pune!', email: 'Hello@IronTemple.in', branch: branchInput() });

      expect(res.status).toBe(201);
      const data = dataOf(res) as {
        gym: { id: string; slug: string; email: string; status: string };
        branch: { gymId: string; timezone: string; countryCode: string };
        role: string;
      };
      expect(data.role).toBe('OWNER');
      expect(data.gym.slug).toMatch(/^iron-temple-pune-[0-9a-f]{5}$/);
      expect(data.gym.email).toBe('hello@irontemple.in');
      expect(data.gym.status).toBe('ACTIVE');
      expect(data.branch).toMatchObject({
        gymId: data.gym.id,
        timezone: 'Asia/Kolkata',
        countryCode: 'IN',
      });

      const mine = await request(app).get('/api/v1/gyms/mine').set('Authorization', owner.auth);
      expect(mine.body).toMatchObject({
        data: [{ gym: { id: data.gym.id }, role: 'OWNER', branchIds: null }],
      });
    });

    it('requires a verified email', async () => {
      const unverified = await registerMobileUser(app);
      const res = await request(app)
        .post('/api/v1/gyms')
        .set('Authorization', `Bearer ${unverified.accessToken}`)
        .send({ name: 'Nope', branch: branchInput() });
      expect(res.status).toBe(403);
      expect(errorOf(res).code).toBe('EMAIL_NOT_VERIFIED');
      expect(await prisma.gym.count()).toBe(0);
    });

    it('rejects a taken slug, case-insensitively', async () => {
      const first = await request(app)
        .post('/api/v1/gyms')
        .set('Authorization', owner.auth)
        .send({ name: 'A', slug: 'iron-temple', branch: branchInput() });
      expect(first.status).toBe(201);

      const taken = await request(app)
        .post('/api/v1/gyms')
        .set('Authorization', owner.auth)
        .send({ name: 'B', slug: 'Iron-Temple', branch: branchInput() });
      expect(taken.status).toBe(409);
      expect(errorOf(taken).code).toBe('SLUG_TAKEN');
      expect(await prisma.gym.count()).toBe(1);
    });

    it('caps how many gyms one user can create', async () => {
      await prisma.gym.createMany({
        data: Array.from({ length: MAX_GYMS_PER_USER }, (_, i) => ({
          name: `Gym ${i}`,
          slug: `capped-gym-${i}`,
          createdById: owner.id,
        })),
      });
      const res = await request(app)
        .post('/api/v1/gyms')
        .set('Authorization', owner.auth)
        .send({ name: 'One too many', branch: branchInput() });
      expect(res.status).toBe(403);
      expect(errorOf(res).code).toBe('GYM_LIMIT_REACHED');
    });

    it.each([
      ['an invalid time zone', { branch: { ...branchInput(), timezone: 'Mars/Olympus' } }],
      ['a bad slug', { slug: 'Not A Slug!' }],
      ['a client-chosen status', { status: 'ACTIVE' }],
      ['a client-chosen owner', { createdById: '019a1b2c-3d4e-7f60-8a9b-0c1d2e3f4a5b' }],
    ])('rejects %s', async (_label, extra) => {
      const res = await request(app)
        .post('/api/v1/gyms')
        .set('Authorization', owner.auth)
        .send({ name: 'X', branch: branchInput(), ...extra });
      expect(res.status).toBe(400);
    });
  });

  describe('GET / PATCH /gyms/:gymId', () => {
    it('lets staff read and only the OWNER update the gym', async () => {
      const { gymId } = await createGym(app, owner);
      const manager = await createUser(app);
      await addStaff(app, owner, gymId, manager, 'MANAGER');

      const read = await request(app)
        .get(`/api/v1/gyms/${gymId}`)
        .set('Authorization', manager.auth);
      expect(read.status).toBe(200);

      const denied = await request(app)
        .patch(`/api/v1/gyms/${gymId}`)
        .set('Authorization', manager.auth)
        .send({ name: 'Renamed' });
      expect(denied.status).toBe(403);
      expect(errorOf(denied).code).toBe('INSUFFICIENT_ROLE');

      const updated = await request(app)
        .patch(`/api/v1/gyms/${gymId}`)
        .set('Authorization', owner.auth)
        .send({ name: 'Renamed', slug: 'renamed-gym', phone: '+919800000000' });
      expect(updated.status).toBe(200);
      expect(dataOf(updated)).toMatchObject({ name: 'Renamed', slug: 'renamed-gym' });
    });

    it('answers 404 for a malformed gym id', async () => {
      const res = await request(app)
        .get('/api/v1/gyms/not-a-uuid')
        .set('Authorization', owner.auth);
      expect(res.status).toBe(404);
      expect(errorOf(res).code).toBe('GYM_NOT_FOUND');
    });
  });

  // ----- Branches -----------------------------------------------------------------------------

  describe('branches', () => {
    it('creates, lists, updates and deactivates branches', async () => {
      const { gymId } = await createGym(app, owner);
      const branchId = await addBranch(app, owner, gymId, 'Kothrud');

      const duplicate = await request(app)
        .post(`/api/v1/gyms/${gymId}/branches`)
        .set('Authorization', owner.auth)
        .send(branchInput('KOTHRUD'));
      expect(duplicate.status).toBe(409);
      expect(errorOf(duplicate).code).toBe('BRANCH_NAME_TAKEN');

      const deactivated = await request(app)
        .patch(`/api/v1/gyms/${gymId}/branches/${branchId}`)
        .set('Authorization', owner.auth)
        .send({ isActive: false, timezone: 'Asia/Dubai' });
      expect(dataOf(deactivated)).toMatchObject({ isActive: false, timezone: 'Asia/Dubai' });

      const active = await request(app)
        .get(`/api/v1/gyms/${gymId}/branches`)
        .set('Authorization', owner.auth);
      expect((active.body as { data: unknown[] }).data).toHaveLength(1);

      const all = await request(app)
        .get(`/api/v1/gyms/${gymId}/branches?includeInactive=true`)
        .set('Authorization', owner.auth);
      expect((all.body as { data: unknown[] }).data).toHaveLength(2);
    });

    it('confines branch-restricted staff to their branches', async () => {
      const { gymId, branchId: main } = await createGym(app, owner);
      const other = await addBranch(app, owner, gymId, 'Baner');
      const manager = await createUser(app);
      await addStaff(app, owner, gymId, manager, 'MANAGER', [other]);

      const list = await request(app)
        .get(`/api/v1/gyms/${gymId}/branches`)
        .set('Authorization', manager.auth);
      expect((list.body as { data: { id: string }[] }).data.map((b) => b.id)).toEqual([other]);

      const hidden = await request(app)
        .get(`/api/v1/gyms/${gymId}/branches/${main}`)
        .set('Authorization', manager.auth);
      expect(hidden.status).toBe(404);

      const editOther = await request(app)
        .patch(`/api/v1/gyms/${gymId}/branches/${main}`)
        .set('Authorization', manager.auth)
        .send({ name: 'Mine now' });
      expect(editOther.status).toBe(404);

      const create = await request(app)
        .post(`/api/v1/gyms/${gymId}/branches`)
        .set('Authorization', manager.auth)
        .send(branchInput('Sneaky'));
      expect(create.status).toBe(403);
      expect(errorOf(create).code).toBe('BRANCH_RESTRICTED');
    });

    it('does not let a TRAINER change branches', async () => {
      const { gymId, branchId } = await createGym(app, owner);
      const trainer = await createUser(app);
      await addStaff(app, owner, gymId, trainer, 'TRAINER');
      const res = await request(app)
        .patch(`/api/v1/gyms/${gymId}/branches/${branchId}`)
        .set('Authorization', trainer.auth)
        .send({ name: 'X' });
      expect(res.status).toBe(403);
    });
  });
});
