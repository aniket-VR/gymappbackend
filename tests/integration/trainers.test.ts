import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { disconnectDatabase } from '../../src/config/database.js';
import { captureEmails, dataOf, errorOf } from '../setup/auth-helpers.js';
import { databaseReachable, resetDatabase } from '../setup/db.js';
import {
  addBranch,
  addStaff,
  createGym,
  createUser,
  staffIdOf,
  type TestUser,
} from '../setup/gym-helpers.js';

const app = createApp();

interface TrainerBody {
  data: { fullName: string; branchIds: string[]; specializations: string[] }[];
  meta: { total: number };
}

describe.skipIf(!databaseReachable)('trainers (real PostgreSQL)', () => {
  let owner: TestUser;
  let manager: TestUser;
  let trainer: TestUser;
  let gymId: string;
  let mainBranch: string;
  let trainerStaff: string;

  const profileUrl = (staffId: string) => `/api/v1/gyms/${gymId}/staff/${staffId}/trainer-profile`;
  const directory = (query = '') => `/api/v1/gyms/${gymId}/trainers${query}`;

  beforeEach(async () => {
    await resetDatabase();
    captureEmails();
    owner = await createUser(app);
    manager = await createUser(app);
    trainer = await createUser(app);
    ({ gymId, branchId: mainBranch } = await createGym(app, owner));
    await addStaff(app, owner, gymId, manager, 'MANAGER');
    trainerStaff = await addStaff(app, owner, gymId, trainer, 'TRAINER');
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await disconnectDatabase();
  });

  it('creates a trainer profile and lists it in the directory', async () => {
    const created = await request(app)
      .post(profileUrl(trainerStaff))
      .set('Authorization', manager.auth)
      .send({
        bio: 'Strength coach, 8 years.',
        experienceYears: 8,
        specializations: ['STRENGTH_TRAINING', 'NUTRITION', 'NUTRITION'],
        certifications: [{ name: 'ACE CPT', issuer: 'ACE', year: 2020 }],
        languages: ['EN', 'hi'],
        branchIds: [mainBranch],
      });
    expect(created.status).toBe(201);
    expect(dataOf(created)).toMatchObject({
      role: 'TRAINER',
      specializations: ['STRENGTH_TRAINING', 'NUTRITION'],
      languages: ['en', 'hi'],
      branchIds: [mainBranch],
      isPublic: false,
      certifications: [{ name: 'ACE CPT', issuer: 'ACE', year: 2020 }],
    });

    const again = await request(app)
      .post(profileUrl(trainerStaff))
      .set('Authorization', owner.auth)
      .send({});
    expect(again.status).toBe(409);
    expect(errorOf(again).code).toBe('TRAINER_PROFILE_EXISTS');

    // Every staff role can read the directory.
    const list = await request(app).get(directory()).set('Authorization', trainer.auth);
    expect((list.body as TrainerBody).meta.total).toBe(1);
  });

  it('lets any role be a trainer, and filters the directory', async () => {
    const ownerStaff = await staffIdOf(app, owner, gymId, owner.id);
    const baner = await addBranch(app, owner, gymId, 'Baner');
    await request(app)
      .post(profileUrl(ownerStaff))
      .set('Authorization', owner.auth)
      .send({ specializations: ['YOGA'], branchIds: [baner] });
    await request(app)
      .post(profileUrl(trainerStaff))
      .set('Authorization', owner.auth)
      .send({ specializations: ['CROSSFIT'], branchIds: [mainBranch] });

    const yoga = await request(app)
      .get(directory('?specialization=YOGA'))
      .set('Authorization', owner.auth);
    expect((yoga.body as TrainerBody).data.map((t) => t.specializations)).toEqual([['YOGA']]);

    const atMain = await request(app)
      .get(directory(`?branchId=${mainBranch}`))
      .set('Authorization', owner.auth);
    expect((atMain.body as TrainerBody).meta.total).toBe(1);
  });

  it('lets a trainer edit their own descriptive fields only', async () => {
    await request(app).post(profileUrl(trainerStaff)).set('Authorization', owner.auth).send({});

    const own = await request(app)
      .patch(profileUrl(trainerStaff))
      .set('Authorization', trainer.auth)
      .send({ bio: 'Now a yoga teacher too', specializations: ['YOGA'] });
    expect(own.status).toBe(200);
    expect(dataOf(own)).toMatchObject({ bio: 'Now a yoga teacher too', specializations: ['YOGA'] });

    for (const body of [{ isPublic: true }, { branchIds: [mainBranch] }]) {
      const res = await request(app)
        .patch(profileUrl(trainerStaff))
        .set('Authorization', trainer.auth)
        .send(body);
      expect(res.status).toBe(403);
      expect(errorOf(res).code).toBe('TRAINER_FIELDS_RESTRICTED');
    }

    // ...and cannot touch another trainer's profile.
    const other = await createUser(app);
    const otherStaff = await addStaff(app, owner, gymId, other, 'TRAINER');
    await request(app).post(profileUrl(otherStaff)).set('Authorization', owner.auth).send({});
    const res = await request(app)
      .patch(profileUrl(otherStaff))
      .set('Authorization', trainer.auth)
      .send({ bio: 'x' });
    expect(res.status).toBe(403);
  });

  it('cannot make someone a trainer without trainers:manage, or above your rank', async () => {
    const reception = await createUser(app);
    await addStaff(app, owner, gymId, reception, 'RECEPTIONIST');
    const byReception = await request(app)
      .post(profileUrl(trainerStaff))
      .set('Authorization', reception.auth)
      .send({});
    expect(byReception.status).toBe(403);

    const ownerStaff = await staffIdOf(app, owner, gymId, owner.id);
    const byManager = await request(app)
      .post(profileUrl(ownerStaff))
      .set('Authorization', manager.auth)
      .send({});
    expect(byManager.status).toBe(403);
    expect(errorOf(byManager).code).toBe('ROLE_NOT_MANAGEABLE');
  });

  it('keeps trainer branches inside the staff member’s branch access', async () => {
    const baner = await addBranch(app, owner, gymId, 'Baner');
    const limited = await createUser(app);
    const limitedStaff = await addStaff(app, owner, gymId, limited, 'TRAINER', [baner]);

    const outside = await request(app)
      .post(profileUrl(limitedStaff))
      .set('Authorization', owner.auth)
      .send({ branchIds: [mainBranch] });
    expect(outside.status).toBe(400);
    expect(errorOf(outside).code).toBe('BRANCH_OUTSIDE_STAFF_ACCESS');

    // Narrowing a trainer's staff access drops trainer branches outside it.
    await request(app)
      .post(profileUrl(trainerStaff))
      .set('Authorization', owner.auth)
      .send({ branchIds: [mainBranch, baner] });
    await request(app)
      .patch(`/api/v1/gyms/${gymId}/staff/${trainerStaff}`)
      .set('Authorization', owner.auth)
      .send({ branchIds: [baner] });
    const after = await request(app).get(profileUrl(trainerStaff)).set('Authorization', owner.auth);
    expect(dataOf(after).branchIds).toEqual([baner]);
  });

  it('shows branch-restricted staff only trainers at their branches', async () => {
    const baner = await addBranch(app, owner, gymId, 'Baner');
    await request(app)
      .post(profileUrl(trainerStaff))
      .set('Authorization', owner.auth)
      .send({ branchIds: [mainBranch] });
    const restricted = await createUser(app);
    await addStaff(app, owner, gymId, restricted, 'RECEPTIONIST', [baner]);

    const list = await request(app).get(directory()).set('Authorization', restricted.auth);
    expect((list.body as TrainerBody).meta.total).toBe(0);
    const one = await request(app)
      .get(profileUrl(trainerStaff))
      .set('Authorization', restricted.auth);
    expect(one.status).toBe(404);
  });

  it('drops revoked staff from the directory and removes profiles on request', async () => {
    await request(app).post(profileUrl(trainerStaff)).set('Authorization', owner.auth).send({});
    await request(app)
      .delete(`/api/v1/gyms/${gymId}/staff/${trainerStaff}`)
      .set('Authorization', owner.auth);
    const list = await request(app).get(directory()).set('Authorization', owner.auth);
    expect((list.body as TrainerBody).meta.total).toBe(0);

    const edit = await request(app)
      .patch(profileUrl(trainerStaff))
      .set('Authorization', owner.auth)
      .send({ bio: 'x' });
    expect(edit.status).toBe(409);
    expect(errorOf(edit).code).toBe('STAFF_REVOKED');

    expect(
      (await request(app).delete(profileUrl(trainerStaff)).set('Authorization', owner.auth)).status,
    ).toBe(204);
    expect(
      (await request(app).get(profileUrl(trainerStaff)).set('Authorization', owner.auth)).status,
    ).toBe(404);
  });

  it('rejects malformed input', async () => {
    for (const body of [
      { specializations: ['JUGGLING'] },
      { languages: ['english'] },
      { experienceYears: 120 },
      { certifications: [{ name: 'X', year: 1800 }] },
      { branchIds: ['not-a-uuid'] },
      { userId: owner.id },
    ]) {
      const res = await request(app)
        .post(profileUrl(trainerStaff))
        .set('Authorization', owner.auth)
        .send(body);
      expect({ body, status: res.status }).toEqual({ body, status: 400 });
    }
  });
});
