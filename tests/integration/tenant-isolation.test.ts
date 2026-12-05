import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { disconnectDatabase } from '../../src/config/database.js';
import { captureEmails, errorOf } from '../setup/auth-helpers.js';
import { databaseReachable, resetDatabase } from '../setup/db.js';
import {
  addStaff,
  branchInput,
  createGym,
  createUser,
  type TestUser,
} from '../setup/gym-helpers.js';

const app = createApp();

/**
 * The core multi-tenancy guarantee: being the OWNER of gym A gives no access whatsoever to gym B,
 * whatever ids are put in the URL or body. Every gym-scoped endpoint is listed here; add new
 * ones as later phases create them.
 */
describe.skipIf(!databaseReachable)('tenant isolation (real PostgreSQL)', () => {
  let ownerA: TestUser;
  let ownerB: TestUser;
  let gymB: { gymId: string; branchId: string };
  let gymBStaffId: string;
  let gymBPlanId: string;
  let gymBMemberId: string;
  let gymBSubscriptionId: string;

  beforeAll(async () => {
    await resetDatabase();
    captureEmails();
    ownerA = await createUser(app);
    ownerB = await createUser(app);
    await createGym(app, ownerA, 'Gym A');
    gymB = await createGym(app, ownerB, 'Gym B');
    const trainer = await createUser(app);
    gymBStaffId = await addStaff(app, ownerB, gymB.gymId, trainer, 'TRAINER');
    const plan = await request(app)
      .post(`/api/v1/gyms/${gymB.gymId}/plans`)
      .set('Authorization', ownerB.auth)
      .send({ name: 'Gold', durationValue: 1, durationUnit: 'MONTH', pricePaise: 100000 });
    gymBPlanId = (plan.body as { data: { id: string } }).data.id;
    const member = await request(app)
      .post(`/api/v1/gyms/${gymB.gymId}/members`)
      .set('Authorization', ownerB.auth)
      .send({ fullName: 'B Member', phone: '+919800000099', homeBranchId: gymB.branchId });
    gymBMemberId = (member.body as { data: { id: string } }).data.id;
    const sub = await request(app)
      .post(`/api/v1/gyms/${gymB.gymId}/members/${gymBMemberId}/subscriptions`)
      .set('Authorization', ownerB.auth)
      .send({ planId: gymBPlanId });
    gymBSubscriptionId = (sub.body as { data: { id: string } }).data.id;
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await disconnectDatabase();
  });

  const endpoints = () => {
    const g = `/api/v1/gyms/${gymB.gymId}`;
    return [
      ['get', g, undefined],
      ['patch', g, { name: 'Pwned' }],
      ['get', `${g}/branches`, undefined],
      ['post', `${g}/branches`, branchInput('Pwned')],
      ['get', `${g}/branches/${gymB.branchId}`, undefined],
      ['patch', `${g}/branches/${gymB.branchId}`, { name: 'Pwned' }],
      ['get', `${g}/staff`, undefined],
      ['post', `${g}/staff`, { email: 'x@example.com', role: 'OWNER' }],
      ['patch', `${g}/staff/${gymBStaffId}`, { role: 'OWNER' }],
      ['delete', `${g}/staff/${gymBStaffId}`, undefined],
      ['get', `${g}/staff/${gymBStaffId}/profile`, undefined],
      ['patch', `${g}/staff/${gymBStaffId}/profile`, { jobTitle: 'Pwned' }],
      ['get', `${g}/trainers`, undefined],
      ['get', `${g}/staff/${gymBStaffId}/trainer-profile`, undefined],
      ['post', `${g}/staff/${gymBStaffId}/trainer-profile`, {}],
      ['patch', `${g}/staff/${gymBStaffId}/trainer-profile`, { bio: 'Pwned' }],
      ['delete', `${g}/staff/${gymBStaffId}/trainer-profile`, undefined],
      ['get', `${g}/plans`, undefined],
      [
        'post',
        `${g}/plans`,
        { name: 'Pwned', durationValue: 1, durationUnit: 'DAY', pricePaise: 0 },
      ],
      ['get', `${g}/plans/${gymBPlanId}`, undefined],
      ['patch', `${g}/plans/${gymBPlanId}`, { pricePaise: 0 }],
      ['get', `${g}/members`, undefined],
      [
        'post',
        `${g}/members`,
        { fullName: 'P', phone: '+919800000098', homeBranchId: gymB.branchId },
      ],
      ['get', `${g}/members/${gymBMemberId}`, undefined],
      ['patch', `${g}/members/${gymBMemberId}`, { fullName: 'Pwned' }],
      ['post', `${g}/members/${gymBMemberId}/account-link`, undefined],
      ['delete', `${g}/members/${gymBMemberId}/account-link`, undefined],
      ['get', `${g}/members/${gymBMemberId}/subscriptions`, undefined],
      ['post', `${g}/members/${gymBMemberId}/subscriptions`, { planId: gymBPlanId }],
      ['get', `${g}/subscriptions/${gymBSubscriptionId}`, undefined],
      ['post', `${g}/subscriptions/${gymBSubscriptionId}/cancel`, { reason: 'Pwned' }],
      ['post', `${g}/subscriptions/${gymBSubscriptionId}/freezes`, { days: 1 }],
      [
        'delete',
        `${g}/subscriptions/${gymBSubscriptionId}/freezes/${gymBSubscriptionId}`,
        undefined,
      ],
    ] as const;
  };

  it("answers 404 GYM_NOT_FOUND to another gym's owner on every gym endpoint", async () => {
    for (const [method, url, body] of endpoints()) {
      const req = request(app)[method](url).set('Authorization', ownerA.auth);
      const res = await (body ? req.send(body) : req);
      expect({ method, url, status: res.status }).toEqual({ method, url, status: 404 });
      expect(errorOf(res).code).toBe('GYM_NOT_FOUND');
    }
  });

  it('answers 401 without a token on every gym endpoint', async () => {
    for (const [method, url] of endpoints()) {
      expect((await request(app)[method](url)).status).toBe(401);
    }
  });

  it('did not change anything in gym B', async () => {
    const gym = await request(app)
      .get(`/api/v1/gyms/${gymB.gymId}`)
      .set('Authorization', ownerB.auth);
    expect(gym.body).toMatchObject({ data: { name: 'Gym B' } });
    const staff = await request(app)
      .get(`/api/v1/gyms/${gymB.gymId}/staff`)
      .set('Authorization', ownerB.auth);
    expect(staff.body).toMatchObject({ meta: { total: 2 } });
    const plan = await request(app)
      .get(`/api/v1/gyms/${gymB.gymId}/plans/${gymBPlanId}`)
      .set('Authorization', ownerB.auth);
    expect(plan.body).toMatchObject({ data: { name: 'Gold', pricePaise: 100000 } });
    const sub = await request(app)
      .get(`/api/v1/gyms/${gymB.gymId}/subscriptions/${gymBSubscriptionId}`)
      .set('Authorization', ownerB.auth);
    expect(sub.body).toMatchObject({ data: { status: 'ACTIVE', cancelledAt: null } });
    const members = await request(app)
      .get(`/api/v1/gyms/${gymB.gymId}/members`)
      .set('Authorization', ownerB.auth);
    expect(members.body).toMatchObject({ meta: { total: 1 }, data: [{ fullName: 'B Member' }] });
  });

  it('ignores attempts to name another gym in the body', async () => {
    const res = await request(app)
      .post(`/api/v1/gyms`)
      .set('Authorization', ownerA.auth)
      .send({ name: 'X', gymId: gymB.gymId, branch: { ...branchInput(), gymId: gymB.gymId } });
    expect(res.status).toBe(400);
  });

  it("lists only the caller's own gyms", async () => {
    const mine = await request(app).get('/api/v1/gyms/mine').set('Authorization', ownerA.auth);
    expect(
      (mine.body as { data: { gym: { name: string } }[] }).data.map((g) => g.gym.name),
    ).toEqual(['Gym A']);
  });
});
