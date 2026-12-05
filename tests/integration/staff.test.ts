import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { disconnectDatabase } from '../../src/config/database.js';
import { captureEmails, dataOf, errorOf } from '../setup/auth-helpers.js';
import { databaseReachable, resetDatabase } from '../setup/db.js';
import { addBranch, addStaff, createGym, createUser, type TestUser } from '../setup/gym-helpers.js';

const app = createApp();

describe.skipIf(!databaseReachable)('gym staff (real PostgreSQL)', () => {
  let owner: TestUser;
  let gymId: string;
  let mainBranch: string;

  const staffUrl = (id = '') => `/api/v1/gyms/${gymId}/staff${id ? `/${id}` : ''}`;

  beforeEach(async () => {
    await resetDatabase();
    captureEmails();
    owner = await createUser(app);
    ({ gymId, branchId: mainBranch } = await createGym(app, owner));
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await disconnectDatabase();
  });

  it('adds staff who can then act in the gym, and lists them', async () => {
    const trainer = await createUser(app);
    expect(
      (await request(app).get(`/api/v1/gyms/${gymId}`).set('Authorization', trainer.auth)).status,
    ).toBe(404);

    await addStaff(app, owner, gymId, trainer, 'TRAINER');
    expect(
      (await request(app).get(`/api/v1/gyms/${gymId}`).set('Authorization', trainer.auth)).status,
    ).toBe(200);

    const list = await request(app).get(staffUrl()).set('Authorization', owner.auth);
    expect(list.body).toMatchObject({ meta: { page: 1, pageSize: 20, total: 2 } });
  });

  it('rejects unknown users and duplicates', async () => {
    const unknown = await request(app)
      .post(staffUrl())
      .set('Authorization', owner.auth)
      .send({ email: 'nobody@example.com', role: 'TRAINER' });
    expect(unknown.status).toBe(404);
    expect(errorOf(unknown).code).toBe('USER_NOT_FOUND');

    const trainer = await createUser(app);
    await addStaff(app, owner, gymId, trainer, 'TRAINER');
    const again = await request(app)
      .post(staffUrl())
      .set('Authorization', owner.auth)
      .send({ email: trainer.email, role: 'TRAINER' });
    expect(again.status).toBe(409);
    expect(errorOf(again).code).toBe('ALREADY_STAFF');
  });

  describe('role hierarchy', () => {
    let manager: TestUser;
    beforeEach(async () => {
      manager = await createUser(app);
      await addStaff(app, owner, gymId, manager, 'MANAGER');
    });

    it('a MANAGER may add roles below MANAGER only', async () => {
      const reception = await createUser(app);
      await addStaff(app, manager, gymId, reception, 'RECEPTIONIST');

      for (const role of ['MANAGER', 'OWNER']) {
        const peer = await createUser(app);
        const res = await request(app)
          .post(staffUrl())
          .set('Authorization', manager.auth)
          .send({ email: peer.email, role });
        expect(res.status).toBe(403);
        expect(errorOf(res).code).toBe('ROLE_NOT_MANAGEABLE');
      }
    });

    it('a MANAGER cannot promote someone to MANAGER or touch the OWNER', async () => {
      const trainer = await createUser(app);
      const trainerStaff = await addStaff(app, manager, gymId, trainer, 'TRAINER');

      const promote = await request(app)
        .patch(staffUrl(trainerStaff))
        .set('Authorization', manager.auth)
        .send({ role: 'MANAGER' });
      expect(promote.status).toBe(403);

      const list = await request(app).get(staffUrl()).set('Authorization', owner.auth);
      const ownerStaff = (list.body as { data: { id: string; role: string }[] }).data.find(
        (s) => s.role === 'OWNER',
      );
      const revokeOwner = await request(app)
        .delete(staffUrl(ownerStaff?.id))
        .set('Authorization', manager.auth);
      expect(revokeOwner.status).toBe(403);
    });

    it('RECEPTIONIST and TRAINER cannot manage staff at all', async () => {
      const reception = await createUser(app);
      await addStaff(app, owner, gymId, reception, 'RECEPTIONIST');
      const target = await createUser(app);
      const res = await request(app)
        .post(staffUrl())
        .set('Authorization', reception.auth)
        .send({ email: target.email, role: 'TRAINER' });
      expect(res.status).toBe(403);
      expect(errorOf(res).code).toBe('INSUFFICIENT_ROLE');
    });

    it('nobody can change their own role', async () => {
      const list = await request(app).get(staffUrl()).set('Authorization', manager.auth);
      const self = (list.body as { data: { id: string; userId: string }[] }).data.find(
        (s) => s.userId === manager.id,
      );
      const res = await request(app)
        .patch(staffUrl(self?.id))
        .set('Authorization', manager.auth)
        .send({ role: 'TRAINER' });
      expect(res.status).toBe(400);
      expect(errorOf(res).code).toBe('CANNOT_MODIFY_SELF');
    });
  });

  describe('owners', () => {
    it('an owner can add a co-owner, and an owner can be demoted only while another remains', async () => {
      const second = await createUser(app);
      const secondStaff = await addStaff(app, owner, gymId, second, 'OWNER');

      // The second owner demotes the first: allowed, one owner remains.
      const list = await request(app).get(staffUrl()).set('Authorization', owner.auth);
      const firstStaff = (list.body as { data: { id: string; userId: string }[] }).data.find(
        (s) => s.userId === owner.id,
      );
      const demote = await request(app)
        .patch(staffUrl(firstStaff?.id))
        .set('Authorization', second.auth)
        .send({ role: 'MANAGER' });
      expect(demote.status).toBe(200);

      // The first (now MANAGER) can no longer touch the remaining owner.
      const back = await request(app)
        .patch(staffUrl(secondStaff))
        .set('Authorization', owner.auth)
        .send({ role: 'MANAGER' });
      expect(back.status).toBe(403);
    });

    it('two owners demoting each other at the same moment never leave the gym ownerless', async () => {
      const second = await createUser(app);
      const secondStaff = await addStaff(app, owner, gymId, second, 'OWNER');
      const list = await request(app).get(staffUrl()).set('Authorization', owner.auth);
      const firstStaff = (list.body as { data: { id: string; userId: string }[] }).data.find(
        (s) => s.userId === owner.id,
      )?.id;

      const results = await Promise.all([
        request(app)
          .patch(staffUrl(secondStaff))
          .set('Authorization', owner.auth)
          .send({ role: 'MANAGER' }),
        request(app)
          .patch(staffUrl(firstStaff))
          .set('Authorization', second.auth)
          .send({ role: 'MANAGER' }),
      ]);
      const statuses = results.map((r) => r.status).sort();
      // One wins; the loser is refused (LAST_OWNER, or 403 because it was demoted first).
      expect(statuses[0]).toBe(200);
      expect(statuses[1]).toBeGreaterThanOrEqual(403);

      const after = await request(app)
        .get(staffUrl())
        .set('Authorization', results[0]?.status === 200 ? owner.auth : second.auth);
      const owners = (after.body as { data: { role: string; status: string }[] }).data.filter(
        (s) => s.role === 'OWNER' && s.status === 'ACTIVE',
      );
      expect(owners).toHaveLength(1);
    });
  });

  describe('branch restrictions', () => {
    it('a branch-restricted manager manages only staff inside their branches', async () => {
      const baner = await addBranch(app, owner, gymId, 'Baner');
      const manager = await createUser(app);
      await addStaff(app, owner, gymId, manager, 'MANAGER', [baner]);

      const inScope = await createUser(app);
      await addStaff(app, manager, gymId, inScope, 'TRAINER', [baner]);

      for (const branchIds of [[mainBranch], undefined]) {
        const outsider = await createUser(app);
        const res = await request(app)
          .post(staffUrl())
          .set('Authorization', manager.auth)
          .send({ email: outsider.email, role: 'TRAINER', ...(branchIds ? { branchIds } : {}) });
        expect(res.status).toBe(403);
        expect(errorOf(res).code).toBe('BRANCH_RESTRICTED');
      }

      const allBranchTrainer = await createUser(app);
      const unrestricted = await addStaff(app, owner, gymId, allBranchTrainer, 'TRAINER');
      const revoke = await request(app)
        .delete(staffUrl(unrestricted))
        .set('Authorization', manager.auth);
      expect(revoke.status).toBe(403);
    });

    it('rejects branch ids from another gym', async () => {
      const otherOwner = await createUser(app);
      const { branchId: foreignBranch } = await createGym(app, otherOwner, 'Other Gym');
      const trainer = await createUser(app);
      const res = await request(app)
        .post(staffUrl())
        .set('Authorization', owner.auth)
        .send({ email: trainer.email, role: 'TRAINER', branchIds: [foreignBranch] });
      expect(res.status).toBe(400);
      expect(errorOf(res).code).toBe('INVALID_BRANCH');
    });

    it('updates and clears branch access', async () => {
      const trainer = await createUser(app);
      const staffId = await addStaff(app, owner, gymId, trainer, 'TRAINER', [mainBranch]);
      const cleared = await request(app)
        .patch(staffUrl(staffId))
        .set('Authorization', owner.auth)
        .send({ branchIds: null });
      expect(dataOf(cleared).branchIds).toBeNull();
    });
  });

  describe('revocation', () => {
    it('takes effect on the very next request, and the person can be re-added', async () => {
      const trainer = await createUser(app);
      const staffId = await addStaff(app, owner, gymId, trainer, 'TRAINER');
      expect(
        (await request(app).get(`/api/v1/gyms/${gymId}`).set('Authorization', trainer.auth)).status,
      ).toBe(200);

      expect(
        (await request(app).delete(staffUrl(staffId)).set('Authorization', owner.auth)).status,
      ).toBe(204);
      expect(
        (await request(app).get(`/api/v1/gyms/${gymId}`).set('Authorization', trainer.auth)).status,
      ).toBe(404);

      const readded = await addStaff(app, owner, gymId, trainer, 'RECEPTIONIST');
      expect(readded).toBe(staffId);
      const mine = await request(app).get('/api/v1/gyms/mine').set('Authorization', trainer.auth);
      expect(mine.body).toMatchObject({ data: [{ role: 'RECEPTIONIST' }] });
    });

    it('an owner cannot revoke themselves, so the API never removes the last owner', async () => {
      const second = await createUser(app);
      await addStaff(app, owner, gymId, second, 'OWNER');
      const list = await request(app).get(staffUrl()).set('Authorization', owner.auth);
      const secondId = (list.body as { data: { id: string; userId: string }[] }).data.find(
        (s) => s.userId === second.id,
      )?.id;
      expect(
        (await request(app).delete(staffUrl(secondId)).set('Authorization', owner.auth)).status,
      ).toBe(204);
      // `owner` is now the only owner. Only an owner can manage an owner, and nobody can change
      // themselves, so the last owner cannot be removed. (The LAST_OWNER guard itself is what
      // protects the concurrent case, tested above.)
      const selfList = await request(app).get(staffUrl()).set('Authorization', owner.auth);
      const selfId = (selfList.body as { data: { id: string; userId: string }[] }).data.find(
        (s) => s.userId === owner.id,
      )?.id;
      const self = await request(app).delete(staffUrl(selfId)).set('Authorization', owner.auth);
      expect(self.status).toBe(400);
      expect(errorOf(self).code).toBe('CANNOT_MODIFY_SELF');
    });
  });
});
