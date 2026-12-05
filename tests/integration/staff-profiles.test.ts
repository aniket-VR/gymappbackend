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

describe.skipIf(!databaseReachable)('staff employment profiles (real PostgreSQL)', () => {
  let owner: TestUser;
  let manager: TestUser;
  let trainer: TestUser;
  let gymId: string;
  let ownerStaff: string;
  let managerStaff: string;
  let trainerStaff: string;

  const url = (staffId: string) => `/api/v1/gyms/${gymId}/staff/${staffId}/profile`;

  beforeEach(async () => {
    await resetDatabase();
    captureEmails();
    owner = await createUser(app);
    manager = await createUser(app);
    trainer = await createUser(app);
    ({ gymId } = await createGym(app, owner));
    managerStaff = await addStaff(app, owner, gymId, manager, 'MANAGER');
    trainerStaff = await addStaff(app, owner, gymId, trainer, 'TRAINER');
    ownerStaff = await staffIdOf(app, owner, gymId, owner.id);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await disconnectDatabase();
  });

  it('starts empty, saves partially, and clears fields with null', async () => {
    const empty = await request(app).get(url(trainerStaff)).set('Authorization', owner.auth);
    expect(dataOf(empty)).toMatchObject({ staffId: trainerStaff, jobTitle: null, updatedAt: null });

    const saved = await request(app)
      .patch(url(trainerStaff))
      .set('Authorization', manager.auth)
      .send({
        jobTitle: 'Senior Trainer',
        employeeCode: 'IT-0042',
        joinedOn: '2026-04-01',
        emergencyContactName: 'Meera Kumar',
        emergencyContactPhone: '+919811111111',
      });
    expect(saved.status).toBe(200);
    expect(dataOf(saved)).toMatchObject({ jobTitle: 'Senior Trainer', joinedOn: '2026-04-01' });

    const cleared = await request(app)
      .patch(url(trainerStaff))
      .set('Authorization', manager.auth)
      .send({ emergencyContactPhone: null, notes: 'Prefers morning shifts' });
    expect(dataOf(cleared)).toMatchObject({
      jobTitle: 'Senior Trainer',
      emergencyContactPhone: null,
      notes: 'Prefers morning shifts',
    });
  });

  it('lets staff read their own details but not anyone else’s without staff:hr', async () => {
    await request(app)
      .patch(url(trainerStaff))
      .set('Authorization', owner.auth)
      .send({ jobTitle: 'Coach' });

    const own = await request(app).get(url(trainerStaff)).set('Authorization', trainer.auth);
    expect(own.status).toBe(200);
    expect(dataOf(own).jobTitle).toBe('Coach');

    const other = await request(app).get(url(managerStaff)).set('Authorization', trainer.auth);
    expect(other.status).toBe(403);

    const editOwn = await request(app)
      .patch(url(trainerStaff))
      .set('Authorization', trainer.auth)
      .send({ jobTitle: 'Head of Everything' });
    expect(editOwn.status).toBe(403);
  });

  it('applies the seniority rule: a manager cannot edit the owner’s details', async () => {
    const res = await request(app)
      .patch(url(ownerStaff))
      .set('Authorization', manager.auth)
      .send({ notes: 'x' });
    expect(res.status).toBe(403);
    expect(errorOf(res).code).toBe('ROLE_NOT_MANAGEABLE');

    const ownByManager = await request(app)
      .patch(url(managerStaff))
      .set('Authorization', manager.auth)
      .send({ jobTitle: 'Gym Manager' });
    expect(ownByManager.status).toBe(200);
  });

  it('validates dates against the stored values and keeps employee codes unique', async () => {
    await request(app)
      .patch(url(trainerStaff))
      .set('Authorization', owner.auth)
      .send({ joinedOn: '2026-04-01' });
    const before = await request(app)
      .patch(url(trainerStaff))
      .set('Authorization', owner.auth)
      .send({ leftOn: '2026-03-31' });
    expect(before.status).toBe(400);
    expect(errorOf(before).code).toBe('INVALID_DATES');

    await request(app)
      .patch(url(trainerStaff))
      .set('Authorization', owner.auth)
      .send({ employeeCode: 'IT-1' });
    const dup = await request(app)
      .patch(url(managerStaff))
      .set('Authorization', owner.auth)
      .send({ employeeCode: 'IT-1' });
    expect(dup.status).toBe(409);
    expect(errorOf(dup).code).toBe('EMPLOYEE_CODE_TAKEN');

    for (const body of [
      { joinedOn: '01-04-2026' },
      { employeeCode: 'bad code!' },
      { salaryPaise: 1 },
    ]) {
      expect(
        (await request(app).patch(url(trainerStaff)).set('Authorization', owner.auth).send(body))
          .status,
      ).toBe(400);
    }
  });

  it('hides staff outside a restricted manager’s branches', async () => {
    const baner = await addBranch(app, owner, gymId, 'Baner');
    const restricted = await createUser(app);
    await addStaff(app, owner, gymId, restricted, 'MANAGER', [baner]);

    // trainerStaff has access to all branches, so is outside the restricted manager's scope.
    const res = await request(app).get(url(trainerStaff)).set('Authorization', restricted.auth);
    expect(res.status).toBe(404);
  });
});
