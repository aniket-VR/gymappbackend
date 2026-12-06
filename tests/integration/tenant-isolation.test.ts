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
  let gymA: { gymId: string; branchId: string };
  let gymBPackageId: string;
  let gymBCreditId: string;
  let gymBSessionId: string;
  let gymBCheckInId: string;
  let gymBPaymentId: string;
  let gymBExpenseId: string;
  let gymBCategoryId: string;

  beforeAll(async () => {
    await resetDatabase();
    captureEmails();
    ownerA = await createUser(app);
    ownerB = await createUser(app);
    gymA = await createGym(app, ownerA, 'Gym A');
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
    await request(app)
      .post(`/api/v1/gyms/${gymB.gymId}/staff/${gymBStaffId}/trainer-profile`)
      .set('Authorization', ownerB.auth)
      .send({});
    const pkg = await request(app)
      .post(`/api/v1/gyms/${gymB.gymId}/pt-packages`)
      .set('Authorization', ownerB.auth)
      .send({ name: 'PT 10', sessionCount: 10, validityDays: 30, pricePaise: 100000 });
    gymBPackageId = (pkg.body as { data: { id: string } }).data.id;
    const credit = await request(app)
      .post(`/api/v1/gyms/${gymB.gymId}/members/${gymBMemberId}/pt-credits`)
      .set('Authorization', ownerB.auth)
      .send({ packageId: gymBPackageId, trainerStaffId: gymBStaffId });
    gymBCreditId = (credit.body as { data: { id: string } }).data.id;
    const logged = await request(app)
      .post(`/api/v1/gyms/${gymB.gymId}/pt-credits/${gymBCreditId}/sessions`)
      .set('Authorization', ownerB.auth)
      .send({});
    gymBSessionId = (logged.body as { data: { sessions: { id: string }[] } }).data.sessions[0]!.id;
    const checkIn = await request(app)
      .post(`/api/v1/gyms/${gymB.gymId}/check-ins`)
      .set('Authorization', ownerB.auth)
      .send({ memberId: gymBMemberId, branchId: gymB.branchId });
    gymBCheckInId = (checkIn.body as { data: { id: string } }).data.id;
    const payment = await request(app)
      .post(`/api/v1/gyms/${gymB.gymId}/payments`)
      .set('Authorization', ownerB.auth)
      .send({ subscriptionId: gymBSubscriptionId, amountPaise: 1000, method: 'CASH' });
    gymBPaymentId = (payment.body as { data: { id: string } }).data.id;
    const categories = await request(app)
      .get(`/api/v1/gyms/${gymB.gymId}/expense-categories`)
      .set('Authorization', ownerB.auth);
    gymBCategoryId = (categories.body as { data: { id: string }[] }).data[0]!.id;
    const expense = await request(app)
      .post(`/api/v1/gyms/${gymB.gymId}/expenses`)
      .set('Authorization', ownerB.auth)
      .send({
        branchId: gymB.branchId,
        categoryId: gymBCategoryId,
        amountPaise: 1000,
        method: 'CASH',
        description: 'Rent',
      });
    gymBExpenseId = (expense.body as { data: { id: string } }).data.id;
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
      ['get', `${g}/pt-packages`, undefined],
      [
        'post',
        `${g}/pt-packages`,
        { name: 'Pwned', sessionCount: 1, validityDays: 1, pricePaise: 0 },
      ],
      ['get', `${g}/pt-packages/${gymBPackageId}`, undefined],
      ['patch', `${g}/pt-packages/${gymBPackageId}`, { pricePaise: 0 }],
      ['get', `${g}/members/${gymBMemberId}/pt-credits`, undefined],
      [
        'post',
        `${g}/members/${gymBMemberId}/pt-credits`,
        { packageId: gymBPackageId, trainerStaffId: gymBStaffId },
      ],
      ['put', `${g}/members/${gymBMemberId}/assigned-trainer`, { trainerStaffId: gymBStaffId }],
      [
        'post',
        `${g}/subscriptions/${gymBSubscriptionId}/pt-credit`,
        { trainerStaffId: gymBStaffId },
      ],
      ['get', `${g}/pt-credits/${gymBCreditId}`, undefined],
      ['patch', `${g}/pt-credits/${gymBCreditId}`, { trainerStaffId: gymBStaffId }],
      ['post', `${g}/pt-credits/${gymBCreditId}/cancel`, { reason: 'Pwned' }],
      ['post', `${g}/pt-credits/${gymBCreditId}/sessions`, {}],
      [
        'post',
        `${g}/pt-credits/${gymBCreditId}/sessions/${gymBSessionId}/void`,
        { reason: 'Pwned' },
      ],
      ['get', `${g}/my-clients`, undefined],
      ['get', `${g}/my-clients/${gymBMemberId}`, undefined],
      ['get', `${g}/check-ins`, undefined],
      ['post', `${g}/check-ins`, { memberId: gymBMemberId, branchId: gymB.branchId }],
      [
        'get',
        `${g}/check-ins/eligibility?memberId=${gymBMemberId}&branchId=${gymB.branchId}`,
        undefined,
      ],
      ['get', `${g}/check-ins/code?branchId=${gymB.branchId}`, undefined],
      ['get', `${g}/check-ins/${gymBCheckInId}`, undefined],
      ['post', `${g}/check-ins/${gymBCheckInId}/void`, { reason: 'Pwned' }],
      ['get', `${g}/payments`, undefined],
      [
        'post',
        `${g}/payments`,
        { subscriptionId: gymBSubscriptionId, amountPaise: 1, method: 'CASH' },
      ],
      [
        'post',
        `${g}/payments/refunds`,
        { subscriptionId: gymBSubscriptionId, amountPaise: 1, method: 'CASH', reason: 'Pwned' },
      ],
      ['get', `${g}/payments/${gymBPaymentId}`, undefined],
      ['get', `${g}/payments/${gymBPaymentId}/receipt`, undefined],
      ['post', `${g}/payments/${gymBPaymentId}/void`, { reason: 'Pwned' }],
      ['get', `${g}/dues`, undefined],
      ['get', `${g}/expense-categories`, undefined],
      ['post', `${g}/expense-categories`, { name: 'Pwned' }],
      ['patch', `${g}/expense-categories/${gymBCategoryId}`, { name: 'Pwned' }],
      ['get', `${g}/expenses`, undefined],
      [
        'post',
        `${g}/expenses`,
        {
          branchId: gymB.branchId,
          categoryId: gymBCategoryId,
          amountPaise: 1,
          method: 'CASH',
          description: 'Pwned',
        },
      ],
      ['get', `${g}/expenses/${gymBExpenseId}`, undefined],
      ['post', `${g}/expenses/${gymBExpenseId}/void`, { reason: 'Pwned' }],
      ['get', `${g}/staff/${gymBStaffId}/pay`, undefined],
      ['put', `${g}/staff/${gymBStaffId}/pay`, { monthlySalaryPaise: 1, ptSessionRatePaise: null }],
      ['get', `${g}/payroll?month=2026-01`, undefined],
      ['get', `${g}/pt-commission?month=2026-01`, undefined],
      ['get', `${g}/my-pay?month=2026-01`, undefined],
      ['get', `${g}/notification-settings`, undefined],
      ['patch', `${g}/notification-settings`, { checkInNotice: true }],
      ['get', `${g}/notifications`, undefined],
      ['get', `${g}/reports/dashboard`, undefined],
      ['get', `${g}/reports/collections`, undefined],
      ['get', `${g}/reports/profit-and-loss`, undefined],
      ['get', `${g}/reports/gst`, undefined],
      ['get', `${g}/reports/memberships`, undefined],
      ['get', `${g}/reports/plans`, undefined],
      ['get', `${g}/reports/attendance`, undefined],
      ['get', `${g}/reports/inactive-members`, undefined],
      ['get', `${g}/reports/trainers`, undefined],
      ['get', `${g}/reports/collections?branchId=${gymB.branchId}&format=csv`, undefined],
      ['get', `${g}/billing`, undefined],
      ['get', `${g}/billing/plans`, undefined],
      ['get', `${g}/billing/invoices`, undefined],
      ['get', `${g}/billing/plan-requests`, undefined],
      ['get', `${g}/branches/${gymB.branchId}/listing`, undefined],
      ['put', `${g}/branches/${gymB.branchId}/listing`, { description: 'Defaced' }],
      ['post', `${g}/branches/${gymB.branchId}/listing/publish`, undefined],
      ['post', `${g}/branches/${gymB.branchId}/listing/unpublish`, undefined],
      ['get', `${g}/leads`, undefined],
      ['get', `${g}/leads/00000000-0000-7000-8000-000000000000`, undefined],
      ['patch', `${g}/leads/00000000-0000-7000-8000-000000000000`, { status: 'CLOSED' }],
      ['post', `${g}/leads/00000000-0000-7000-8000-000000000000/convert`, {}],
      [
        'post',
        `${g}/billing/plan-requests`,
        { planId: '00000000-0000-7000-8000-000000000000', billingCycle: 'MONTHLY' },
      ],
      [
        'post',
        `${g}/payroll/salary-payouts`,
        {
          staffId: gymBStaffId,
          month: '2026-01',
          amountPaise: 1,
          method: 'CASH',
          branchId: gymB.branchId,
        },
      ],
      [
        'post',
        `${g}/payroll/commission-payouts`,
        {
          staffId: gymBStaffId,
          month: '2026-01',
          amountPaise: 1,
          method: 'CASH',
          branchId: gymB.branchId,
        },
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

  it("does not find gym B's PT records through gym A's own URLs", async () => {
    const a = `/api/v1/gyms/${gymA.gymId}`;
    const probes = [
      ['get', `${a}/pt-packages/${gymBPackageId}`, undefined, 'PT_PACKAGE_NOT_FOUND'],
      ['get', `${a}/pt-credits/${gymBCreditId}`, undefined, 'PT_CREDIT_NOT_FOUND'],
      ['post', `${a}/pt-credits/${gymBCreditId}/sessions`, {}, 'PT_CREDIT_NOT_FOUND'],
      ['post', `${a}/pt-credits/${gymBCreditId}/cancel`, { reason: 'x' }, 'PT_CREDIT_NOT_FOUND'],
      ['get', `${a}/members/${gymBMemberId}/pt-credits`, undefined, 'MEMBER_NOT_FOUND'],
      ['get', `${a}/check-ins/${gymBCheckInId}`, undefined, 'CHECK_IN_NOT_FOUND'],
      ['post', `${a}/check-ins/${gymBCheckInId}/void`, { reason: 'x' }, 'CHECK_IN_NOT_FOUND'],
      ['get', `${a}/check-ins/code?branchId=${gymB.branchId}`, undefined, 'BRANCH_NOT_FOUND'],
      [
        'post',
        `${a}/check-ins`,
        { memberId: gymBMemberId, branchId: gymA.branchId },
        'MEMBER_NOT_FOUND',
      ],
      [
        'get',
        `${a}/check-ins/eligibility?memberId=${gymBMemberId}&branchId=${gymA.branchId}`,
        undefined,
        'MEMBER_NOT_FOUND',
      ],
      ['get', `${a}/payments/${gymBPaymentId}`, undefined, 'PAYMENT_NOT_FOUND'],
      ['get', `${a}/payments/${gymBPaymentId}/receipt`, undefined, 'PAYMENT_NOT_FOUND'],
      ['post', `${a}/payments/${gymBPaymentId}/void`, { reason: 'x' }, 'PAYMENT_NOT_FOUND'],
      [
        'post',
        `${a}/payments`,
        { subscriptionId: gymBSubscriptionId, amountPaise: 1, method: 'CASH' },
        'SUBSCRIPTION_NOT_FOUND',
      ],
      [
        'post',
        `${a}/payments/refunds`,
        { subscriptionId: gymBSubscriptionId, amountPaise: 1, method: 'CASH', reason: 'x' },
        'SUBSCRIPTION_NOT_FOUND',
      ],
      ['get', `${a}/expenses/${gymBExpenseId}`, undefined, 'EXPENSE_NOT_FOUND'],
      ['post', `${a}/expenses/${gymBExpenseId}/void`, { reason: 'x' }, 'EXPENSE_NOT_FOUND'],
      [
        'patch',
        `${a}/expense-categories/${gymBCategoryId}`,
        { name: 'x' },
        'EXPENSE_CATEGORY_NOT_FOUND',
      ],
      ['get', `${a}/staff/${gymBStaffId}/pay`, undefined, 'STAFF_NOT_FOUND'],
      [
        'put',
        `${a}/staff/${gymBStaffId}/pay`,
        { monthlySalaryPaise: 1, ptSessionRatePaise: null },
        'STAFF_NOT_FOUND',
      ],
      [
        'post',
        `${a}/payroll/salary-payouts`,
        {
          staffId: gymBStaffId,
          month: '2026-01',
          amountPaise: 1,
          method: 'CASH',
          branchId: gymA.branchId,
        },
        'STAFF_NOT_FOUND',
      ],
    ] as const;
    for (const [method, url, body, code] of probes) {
      const req = request(app)[method](url).set('Authorization', ownerA.auth);
      const res = await (body ? req.send(body) : req);
      expect({ url, status: res.status, code: errorOf(res).code }).toEqual({
        url,
        status: 404,
        code,
      });
    }
  });

  it('answers 401 without a token on every gym endpoint', async () => {
    for (const [method, url] of endpoints()) {
      expect((await request(app)[method](url)).status).toBe(401);
    }
  });

  it("never counts gym B's money or members in gym A's reports", async () => {
    const a = `/api/v1/gyms/${gymA.gymId}/reports`;
    const collections = await request(app)
      .get(`${a}/collections`)
      .set('Authorization', ownerA.auth);
    expect(collections.body).toMatchObject({
      data: { totals: { collectedPaise: 0, payments: 0 } },
    });
    const dashboard = await request(app).get(`${a}/dashboard`).set('Authorization', ownerA.auth);
    expect(dashboard.body).toMatchObject({
      data: { members: { running: 0 }, dues: { sales: 0 }, expenses: { monthPaise: 0 } },
    });
    const viaBranch = await request(app)
      .get(`${a}/collections?branchId=${gymB.branchId}`)
      .set('Authorization', ownerA.auth);
    expect(errorOf(viaBranch).code).toBe('INVALID_BRANCH');
    // Gym B itself does see its payment.
    const own = await request(app)
      .get(`/api/v1/gyms/${gymB.gymId}/reports/collections`)
      .set('Authorization', ownerB.auth);
    expect(own.body).toMatchObject({ data: { totals: { collectedPaise: 1000, payments: 1 } } });
  });

  it("does not check gym B's members in at gym B's branch through gym A", async () => {
    const res = await request(app)
      .post(`/api/v1/gyms/${gymA.gymId}/check-ins`)
      .set('Authorization', ownerA.auth)
      .send({ memberId: gymBMemberId, branchId: gymB.branchId });
    expect(errorOf(res).code).toBe('INVALID_BRANCH');
  });

  it('did not change anything in gym B', async () => {
    const checkIns = await request(app)
      .get(`/api/v1/gyms/${gymB.gymId}/check-ins?status=ALL`)
      .set('Authorization', ownerB.auth);
    expect(checkIns.body).toMatchObject({
      meta: { total: 1 },
      data: [{ id: gymBCheckInId, voided: false }],
    });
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
    expect(sub.body).toMatchObject({
      data: { status: 'ACTIVE', cancelledAt: null, amountPaidPaise: 1000 },
    });
    const payment = await request(app)
      .get(`/api/v1/gyms/${gymB.gymId}/payments/${gymBPaymentId}`)
      .set('Authorization', ownerB.auth);
    expect(payment.body).toMatchObject({ data: { voided: false, amountPaise: 1000 } });
    const expense = await request(app)
      .get(`/api/v1/gyms/${gymB.gymId}/expenses?status=ALL`)
      .set('Authorization', ownerB.auth);
    expect(expense.body).toMatchObject({
      meta: { total: 1 },
      data: [{ id: gymBExpenseId, voided: false, amountPaise: 1000 }],
    });
    const pay = await request(app)
      .get(`/api/v1/gyms/${gymB.gymId}/staff/${gymBStaffId}/pay`)
      .set('Authorization', ownerB.auth);
    expect(pay.body).toMatchObject({ data: { monthlySalaryPaise: null } });
    const notificationSettings = await request(app)
      .get(`/api/v1/gyms/${gymB.gymId}/notification-settings`)
      .set('Authorization', ownerB.auth);
    expect(notificationSettings.body).toMatchObject({ data: { checkInNotice: false } });
    const members = await request(app)
      .get(`/api/v1/gyms/${gymB.gymId}/members`)
      .set('Authorization', ownerB.auth);
    expect(members.body).toMatchObject({
      meta: { total: 1 },
      data: [{ fullName: 'B Member', assignedTrainer: null }],
    });
    const credit = await request(app)
      .get(`/api/v1/gyms/${gymB.gymId}/pt-credits/${gymBCreditId}`)
      .set('Authorization', ownerB.auth);
    expect(credit.body).toMatchObject({
      data: { status: 'ACTIVE', sessionsUsed: 1, sessions: [{ voided: false }] },
    });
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
