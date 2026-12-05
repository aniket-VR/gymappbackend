import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { disconnectDatabase } from '../../src/config/database.js';
import { addDays, todayIn } from '../../src/utils/dates.js';
import { captureEmails, dataOf, errorOf, registerMobileUser } from '../setup/auth-helpers.js';
import { databaseReachable, resetDatabase } from '../setup/db.js';
import {
  addBranch,
  addStaff,
  createGym,
  createMember,
  createPlan,
  createUser,
  type TestUser,
} from '../setup/gym-helpers.js';

const app = createApp();

interface MemberBody {
  id: string;
  memberNumber: number;
  fullName: string;
  appLinked: boolean;
  membership: { status: string };
}
interface MemberList {
  data: MemberBody[];
  meta: { total: number };
}

describe.skipIf(!databaseReachable)('members (real PostgreSQL)', () => {
  let owner: TestUser;
  let gymId: string;
  let mainBranch: string;

  const membersUrl = (query = '') => `/api/v1/gyms/${gymId}/members${query}`;
  const memberUrl = (memberId: string, suffix = '') =>
    `/api/v1/gyms/${gymId}/members/${memberId}${suffix}`;
  const asMember = (res: request.Response) => dataOf(res) as unknown as MemberBody;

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

  it('registers members with sequential numbers and sensible defaults', async () => {
    const res = await request(app).post(membersUrl()).set('Authorization', owner.auth).send({
      fullName: 'Asha Patil',
      phone: '+919876543210',
      email: ' Asha@Example.com ',
      gender: 'FEMALE',
      dateOfBirth: '1995-08-21',
      homeBranchId: mainBranch,
    });
    expect(res.status).toBe(201);
    expect(dataOf(res)).toMatchObject({
      memberNumber: 1,
      fullName: 'Asha Patil',
      email: 'asha@example.com',
      joinedOn: todayIn('Asia/Kolkata'),
      status: 'ACTIVE',
      appLinked: false,
      membership: { status: 'NONE', subscriptionId: null },
    });

    // Concurrent registrations still get distinct numbers.
    const ids = await Promise.all(
      [1, 2, 3, 4].map(() => createMember(app, owner, gymId, mainBranch)),
    );
    const list = await request(app)
      .get(membersUrl('?pageSize=100'))
      .set('Authorization', owner.auth);
    const numbers = (list.body as MemberList).data.map((m) => m.memberNumber).sort();
    expect(numbers).toEqual([1, 2, 3, 4, 5]);
    expect(new Set(ids).size).toBe(4);
  });

  it('rejects invalid member data', async () => {
    const other = await createUser(app);
    const otherGym = await createGym(app, other, 'Other Gym');
    const base = { fullName: 'X', phone: '+919876543210', homeBranchId: mainBranch };
    for (const body of [
      { ...base, phone: '9876543210' }, // not E.164
      { ...base, dateOfBirth: addDays(todayIn('UTC'), 2) },
      { ...base, joinedOn: addDays(todayIn('Asia/Kolkata'), 2) },
      { ...base, gymId }, // unknown field
      { ...base, fullName: '  ' },
    ]) {
      const res = await request(app).post(membersUrl()).set('Authorization', owner.auth).send(body);
      expect({ body, status: res.status }).toEqual({ body, status: 400 });
    }
    const foreign = await request(app)
      .post(membersUrl())
      .set('Authorization', owner.auth)
      .send({ ...base, homeBranchId: otherGym.branchId });
    expect(errorOf(foreign).code).toBe('INVALID_BRANCH');

    await request(app)
      .patch(`/api/v1/gyms/${gymId}/branches/${mainBranch}`)
      .set('Authorization', owner.auth)
      .send({ isActive: false });
    const inactive = await request(app)
      .post(membersUrl())
      .set('Authorization', owner.auth)
      .send(base);
    expect(errorOf(inactive).code).toBe('BRANCH_INACTIVE');
  });

  it('searches by name, phone, email and member number', async () => {
    await createMember(app, owner, gymId, mainBranch, {
      fullName: 'Asha Patil',
      phone: '+919811111111',
    });
    await createMember(app, owner, gymId, mainBranch, {
      fullName: 'Rahul Deshmukh',
      phone: '+919822222222',
      email: 'rahul@example.com',
    });
    const names = async (search: string) => {
      const res = await request(app)
        .get(membersUrl(`?search=${encodeURIComponent(search)}`))
        .set('Authorization', owner.auth);
      return (res.body as MemberList).data.map((m) => m.fullName);
    };
    expect(await names('asha')).toEqual(['Asha Patil']);
    expect(await names('98222')).toEqual(['Rahul Deshmukh']);
    expect(await names('RAHUL@')).toEqual(['Rahul Deshmukh']);
    expect(await names('#1')).toEqual(['Asha Patil']);
    expect(await names('nobody')).toEqual([]);
  });

  it('gives trainers no access to members; receptionists can register', async () => {
    const trainer = await createUser(app);
    await addStaff(app, owner, gymId, trainer, 'TRAINER');
    const res = await request(app).get(membersUrl()).set('Authorization', trainer.auth);
    expect(res.status).toBe(403);
    expect(errorOf(res).code).toBe('INSUFFICIENT_ROLE');

    const reception = await createUser(app);
    await addStaff(app, owner, gymId, reception, 'RECEPTIONIST');
    await createMember(app, reception, gymId, mainBranch);
  });

  it('confines branch-restricted staff to members of their branches', async () => {
    const baner = await addBranch(app, owner, gymId, 'Baner');
    const atMain = await createMember(app, owner, gymId, mainBranch, { fullName: 'Main Member' });
    await createMember(app, owner, gymId, baner, { fullName: 'Baner Member' });
    const reception = await createUser(app);
    await addStaff(app, owner, gymId, reception, 'RECEPTIONIST', [baner]);

    const list = await request(app).get(membersUrl()).set('Authorization', reception.auth);
    expect((list.body as MemberList).data.map((m) => m.fullName)).toEqual(['Baner Member']);
    for (const res of [
      await request(app).get(memberUrl(atMain)).set('Authorization', reception.auth),
      await request(app)
        .patch(memberUrl(atMain))
        .set('Authorization', reception.auth)
        .send({ fullName: 'x' }),
      await request(app)
        .get(memberUrl(atMain, '/subscriptions'))
        .set('Authorization', reception.auth),
    ]) {
      expect(res.status).toBe(404);
      expect(errorOf(res).code).toBe('MEMBER_NOT_FOUND');
    }
    const elsewhere = await request(app)
      .post(membersUrl())
      .set('Authorization', reception.auth)
      .send({ fullName: 'X', phone: '+919800000001', homeBranchId: mainBranch });
    expect(errorOf(elsewhere).code).toBe('BRANCH_RESTRICTED');
  });

  it('archives members without running subscriptions only', async () => {
    const idle = await createMember(app, owner, gymId, mainBranch, { fullName: 'Idle' });
    const archived = await request(app)
      .patch(memberUrl(idle))
      .set('Authorization', owner.auth)
      .send({ status: 'ARCHIVED' });
    expect(dataOf(archived)).toMatchObject({ status: 'ARCHIVED' });
    expect(
      ((await request(app).get(membersUrl()).set('Authorization', owner.auth)).body as MemberList)
        .meta.total,
    ).toBe(0);
    const former = await request(app)
      .get(membersUrl('?status=ARCHIVED'))
      .set('Authorization', owner.auth);
    expect((former.body as MemberList).data.map((m) => m.fullName)).toEqual(['Idle']);

    const planId = await createPlan(app, owner, gymId);
    const sale = await request(app)
      .post(memberUrl(idle, '/subscriptions'))
      .set('Authorization', owner.auth)
      .send({ planId });
    expect(errorOf(sale).code).toBe('MEMBER_ARCHIVED');

    const busy = await createMember(app, owner, gymId, mainBranch);
    await request(app)
      .post(memberUrl(busy, '/subscriptions'))
      .set('Authorization', owner.auth)
      .send({ planId });
    const refused = await request(app)
      .patch(memberUrl(busy))
      .set('Authorization', owner.auth)
      .send({ status: 'ARCHIVED' });
    expect(refused.status).toBe(409);
    expect(errorOf(refused).code).toBe('MEMBER_HAS_ACTIVE_SUBSCRIPTION');
  });

  describe('app accounts', () => {
    it('links a verified account by email and shows the membership in the member app', async () => {
      const person = await createUser(app); // verified
      const memberId = await createMember(app, owner, gymId, mainBranch, {
        email: person.email,
        notes: 'Knee injury - staff only',
      });
      const planId = await createPlan(app, owner, gymId, { name: 'Gold' });
      await request(app)
        .post(memberUrl(memberId, '/subscriptions'))
        .set('Authorization', owner.auth)
        .send({ planId, discountPaise: 5000, discountReason: 'Staff friend' });

      const linked = await request(app)
        .post(memberUrl(memberId, '/account-link'))
        .set('Authorization', owner.auth);
      expect(linked.status).toBe(200);
      expect(asMember(linked).appLinked).toBe(true);

      const mine = await request(app)
        .get('/api/v1/users/me/memberships')
        .set('Authorization', person.auth);
      expect(mine.status).toBe(200);
      const memberships = (mine.body as { data: Record<string, unknown>[] }).data;
      expect(memberships).toHaveLength(1);
      expect(memberships[0]).toMatchObject({
        memberId,
        memberNumber: 1,
        gym: { id: gymId, name: 'Iron Temple' },
        homeBranch: { id: mainBranch },
        subscriptions: [{ planName: 'Gold', status: 'ACTIVE', totalPaise: 95000 }],
      });
      // Staff-only details never reach the member app.
      const raw = JSON.stringify(mine.body);
      for (const secret of ['Knee injury', 'Staff friend', 'discountReason', 'soldById', 'notes']) {
        expect(raw).not.toContain(secret);
      }

      // Other people see nothing.
      const stranger = await createUser(app);
      const theirs = await request(app)
        .get('/api/v1/users/me/memberships')
        .set('Authorization', stranger.auth);
      expect((theirs.body as { data: unknown[] }).data).toEqual([]);
      expect(
        (
          await request(app)
            .delete(`/api/v1/users/me/memberships/${memberId}`)
            .set('Authorization', stranger.auth)
        ).status,
      ).toBe(404);

      // The member can unlink themselves; the gym keeps the record.
      const unlink = await request(app)
        .delete(`/api/v1/users/me/memberships/${memberId}`)
        .set('Authorization', person.auth);
      expect(unlink.status).toBe(204);
      const after = await request(app).get(memberUrl(memberId)).set('Authorization', owner.auth);
      expect(asMember(after).appLinked).toBe(false);
    });

    it('refuses unverified or unknown accounts and double links', async () => {
      const noEmail = await createMember(app, owner, gymId, mainBranch);
      expect(
        errorOf(
          await request(app)
            .post(memberUrl(noEmail, '/account-link'))
            .set('Authorization', owner.auth),
        ).code,
      ).toBe('MEMBER_EMAIL_MISSING');

      const unverified = await registerMobileUser(app);
      for (const email of [unverified.email, 'nobody@example.com']) {
        const memberId = await createMember(app, owner, gymId, mainBranch, { email });
        const res = await request(app)
          .post(memberUrl(memberId, '/account-link'))
          .set('Authorization', owner.auth);
        expect(res.status).toBe(404);
        expect(errorOf(res).code).toBe('ACCOUNT_NOT_FOUND');
      }

      const person = await createUser(app);
      const first = await createMember(app, owner, gymId, mainBranch, { email: person.email });
      const second = await createMember(app, owner, gymId, mainBranch, { email: person.email });
      await request(app).post(memberUrl(first, '/account-link')).set('Authorization', owner.auth);
      const again = await request(app)
        .post(memberUrl(second, '/account-link'))
        .set('Authorization', owner.auth);
      expect(errorOf(again).code).toBe('ACCOUNT_ALREADY_LINKED');

      const staffUnlink = await request(app)
        .delete(memberUrl(first, '/account-link'))
        .set('Authorization', owner.auth);
      expect(asMember(staffUnlink).appLinked).toBe(false);
    });
  });
});
