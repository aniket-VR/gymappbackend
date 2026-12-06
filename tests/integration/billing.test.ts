import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { disconnectDatabase, prisma } from '../../src/config/database.js';
import { withSystemTenant, withTenant } from '../../src/config/tenancy.js';
import { createCheckInCodes } from '../../src/modules/attendance/check-in-codes.js';
import { assertWithinLimit, platformToday } from '../../src/modules/billing/billing.entitlement.js';
import { countActiveBranches } from '../../src/modules/billing/billing.repository.js';
import { runGymBilling } from '../../src/modules/billing/billing.renewals.js';
import { periodEnd } from '../../src/modules/billing/billing.rules.js';
import { financialYear } from '../../src/modules/payments/payments.rules.js';
import { Outbox } from '../../src/modules/notifications/notifications.outbox.js';
import { runGymReminders } from '../../src/modules/notifications/notifications.reminders.js';
import { addDays } from '../../src/utils/dates.js';
import { captureEmails, dataOf, errorOf } from '../setup/auth-helpers.js';
import { databaseReachable, ownerPrisma, resetDatabase } from '../setup/db.js';
import {
  addBranch,
  addStaff,
  createGym,
  createMember,
  createPlan,
  createUser,
  staffIdOf,
  type TestUser,
} from '../setup/gym-helpers.js';

const app = createApp();

interface Invoice {
  id: string;
  invoiceNo: string;
  status: string;
  periodStart: string;
  periodEnd: string;
  totalPaise: number;
  taxablePaise: number;
  gstPaise: number;
  autoRenewal: boolean;
}

describe.skipIf(!databaseReachable)('platform subscriptions (real PostgreSQL)', () => {
  let admin: TestUser;
  let owner: TestUser;
  let gymId: string;
  let branchId: string;
  let today: string;
  const plans = new Map<string, string>();

  const g = (path: string) => `/api/v1/gyms/${gymId}${path}`;
  const get = (actor: TestUser, path: string) =>
    request(app).get(path).set('Authorization', actor.auth);
  const post = (actor: TestUser, path: string, body: Record<string, unknown> = {}) =>
    request(app).post(path).set('Authorization', actor.auth).send(body);
  const status = async (actor: TestUser = owner) => {
    const res = await get(actor, g('/billing'));
    expect(res.status).toBe(200);
    return dataOf(res) as {
      status: string;
      readOnly: boolean;
      plan: { code: string; features: string[] };
      trialEndOn: string;
      accessEndsOn: string | null;
      graceEndsOn: string | null;
      usage: { branches: number; activeMembers: number; staff: number } | null;
    };
  };
  const issue = async (body: Record<string, unknown>, gym = gymId) => {
    const res = await post(admin, `/api/v1/admin/gyms/${gym}/platform-invoices`, body);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return dataOf(res) as unknown as Invoice;
  };
  const pay = async (invoiceId: string) => {
    const res = await post(admin, `/api/v1/admin/platform-invoices/${invoiceId}/payment`, {
      method: 'BANK_TRANSFER',
      reference: 'NEFT-123',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return dataOf(res) as unknown as Invoice;
  };
  /** Puts the gym on a tier from `start` (default today) with a paid monthly invoice. */
  const putOn = async (code: string, start = today, gym = gymId) =>
    pay(
      (await issue({ planId: plans.get(code), billingCycle: 'MONTHLY', periodStart: start }, gym))
        .id,
    );
  const setTrial = async (body: Record<string, unknown>) => {
    const res = await request(app)
      .patch(`/api/v1/admin/gyms/${gymId}/billing`)
      .set('Authorization', admin.auth)
      .send({ reason: 'test', ...body });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
  };
  /** A private tier with the given limits, for this test only. */
  const customTier = async (body: Record<string, unknown>) => {
    const code = `t-${Math.random().toString(36).slice(2, 10)}`;
    const res = await post(admin, '/api/v1/admin/platform-plans', {
      code,
      name: `Tier ${code}`,
      isPublic: false,
      maxBranches: null,
      maxActiveMembers: null,
      maxStaff: null,
      monthlyPricePaise: 10000,
      ...body,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    plans.set(code, (dataOf(res) as { id: string }).id);
    return code;
  };
  const sell = (member: string, plan: string) =>
    post(owner, g(`/members/${member}/subscriptions`), { planId: plan });

  beforeEach(async () => {
    await resetDatabase();
    captureEmails();
    today = platformToday();
    admin = await createUser(app);
    await prisma.user.update({ where: { id: admin.id }, data: { platformRole: 'SUPER_ADMIN' } });
    owner = await createUser(app);
    ({ gymId, branchId } = await createGym(app, owner));
    const tiers = await get(admin, '/api/v1/admin/platform-plans');
    for (const tier of (tiers.body as { data: { id: string; code: string }[] }).data) {
      plans.set(tier.code, tier.id);
    }
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await disconnectDatabase();
  });

  describe('status and trial', () => {
    it('starts every new gym on a free trial of the trial tier, visible to all staff', async () => {
      const trainer = await createUser(app);
      await addStaff(app, owner, gymId, trainer, 'TRAINER');
      const trial = await status(trainer);
      expect(trial.plan.features).toEqual(
        expect.arrayContaining(['REPORTS', 'REPORT_EXPORT', 'SELF_CHECK_IN', 'PUSH_NOTIFICATIONS']),
      );
      expect(trial).toMatchObject({
        status: 'TRIAL',
        readOnly: false,
        plan: { code: 'pro' },
        trialEndOn: addDays(today, 13),
        accessEndsOn: addDays(today, 13),
        graceEndsOn: addDays(today, 20),
        usage: null,
      });
      expect((await status(owner)).usage).toEqual({ branches: 1, activeMembers: 0, staff: 2 });
      // Amounts are for OWNER/MANAGER only.
      expect((await get(trainer, g('/billing/invoices'))).status).toBe(403);
      expect((await get(trainer, g('/billing/plans'))).status).toBe(403);
      const res = await get(owner, g('/billing'));
      expect(res.headers['cache-control']).toBe('no-store');
    });

    it('lists only public tiers on sale to owners', async () => {
      await customTier({});
      const res = await get(owner, g('/billing/plans'));
      expect((res.body as { data: { code: string }[] }).data.map((p) => p.code)).toEqual([
        'starter',
        'growth',
        'pro',
      ]);
    });

    it('goes into grace after the trial, then read-only', async () => {
      await setTrial({ trialEndOn: addDays(today, -1), graceDays: 3 });
      expect(await status()).toMatchObject({ status: 'GRACE', graceEndsOn: addDays(today, 2) });
      // Everything still works in grace.
      await createMember(app, owner, gymId, branchId);

      await setTrial({ graceDays: 0 });
      expect(await status()).toMatchObject({ status: 'READ_ONLY', readOnly: true });
    });
  });

  describe('read-only', () => {
    beforeEach(async () => {
      await setTrial({ trialEndOn: addDays(today, -1), graceDays: 0 });
    });

    it('refuses writes with 402 but keeps reads, exports and the way out open', async () => {
      const manager = await createUser(app);
      // Staff added before the lapse (written directly: adding is a write).
      await withSystemTenant(gymId, (db) =>
        db.gymStaff.create({ data: { gymId, userId: manager.id, role: 'MANAGER' } }),
      );

      const write = await post(owner, g('/members'), { fullName: 'A', homeBranchId: branchId });
      expect(write.status).toBe(402);
      expect(errorOf(write).code).toBe('SUBSCRIPTION_READ_ONLY');
      expect((await post(owner, g('/branches'), { name: 'X' })).status).toBe(402);

      expect((await get(owner, g('/members'))).status).toBe(200);
      expect((await get(owner, g('/reports/dashboard'))).status).toBe(200);
      expect((await get(owner, g('/reports/collections?format=csv'))).status).toBe(200);

      // Allowed: billing details, revoking staff, asking for a tier.
      const gstin = await request(app)
        .patch(g(''))
        .set('Authorization', owner.auth)
        .send({ legalName: 'Iron Temple Fitness LLP' });
      expect(gstin.status).toBe(200);
      const managerStaffId = await staffIdOf(app, owner, gymId, manager.id);
      const revoke = await request(app)
        .delete(g(`/staff/${managerStaffId}`))
        .set('Authorization', owner.auth);
      expect(revoke.status).toBe(204);
      const ask = await post(owner, g('/billing/plan-requests'), {
        planId: plans.get('growth'),
        billingCycle: 'YEARLY',
      });
      expect(ask.status).toBe(201);

      // The administrator answers with an invoice; once paid the gym is writable again.
      const invoice = await issue({
        planId: plans.get('growth'),
        billingCycle: 'YEARLY',
        planRequestId: (dataOf(ask) as { id: string }).id,
      });
      expect(invoice).toMatchObject({ periodStart: today, periodEnd: periodEnd(today, 'YEARLY') });
      expect(
        (await post(owner, g('/members'), { fullName: 'A', homeBranchId: branchId })).status,
      ).toBe(402);
      await pay(invoice.id);
      expect(await status()).toMatchObject({ status: 'ACTIVE', plan: { code: 'growth' } });
      await createMember(app, owner, gymId, branchId);
      const requests = await get(owner, g('/billing/plan-requests'));
      expect(requests.body).toMatchObject({
        data: [{ status: 'FULFILLED', invoiceId: invoice.id }],
      });
    });

    it('stops member self check-in', async () => {
      const person = await createUser(app);
      const code = createCheckInCodes(process.env['CHECK_IN_CODE_SECRET'] ?? '').issue(
        gymId,
        branchId,
      ).code;
      const res = await post(person, '/api/v1/users/me/check-ins', { code });
      expect(errorOf(res).code).toBe('SUBSCRIPTION_READ_ONLY');
    });
  });

  describe('tier limits and features', () => {
    it('limits branches, staff and active members, counting only what is live', async () => {
      const tier = await customTier({ maxBranches: 2, maxStaff: 2, maxActiveMembers: 1 });
      await putOn(tier);

      // Branches: the second fits, the third does not; a closed one frees its slot.
      const baner = await addBranch(app, owner, gymId, 'Baner');
      const third = await post(owner, g('/branches'), {
        name: 'Wakad',
        addressLine1: '1 Road',
        city: 'Pune',
        state: 'Maharashtra',
        postalCode: '411057',
      });
      expect(third.status).toBe(403);
      expect(errorOf(third)).toMatchObject({
        code: 'PLAN_LIMIT_REACHED',
        details: [{ limit: 'branches', max: 2, current: 2 }],
      });
      const close = (isActive: boolean) =>
        request(app)
          .patch(g(`/branches/${baner}`))
          .set('Authorization', owner.auth)
          .send({ isActive });
      expect((await close(false)).status).toBe(200);
      const wakad = await addBranch(app, owner, gymId, 'Wakad');
      expect(errorOf(await close(true)).code).toBe('PLAN_LIMIT_REACHED');
      expect(wakad).toBeTruthy();

      // Staff seats: owner + one more.
      await addStaff(app, owner, gymId, await createUser(app), 'RECEPTIONIST');
      const extra = await createUser(app);
      const seat = await post(owner, g('/staff'), { email: extra.email, role: 'TRAINER' });
      expect(errorOf(seat).details).toEqual([{ limit: 'staff', max: 2, current: 2 }]);

      // Active members: one; renewing that member adds nobody.
      const plan = await createPlan(app, owner, gymId);
      const a = await createMember(app, owner, gymId, branchId);
      const b = await createMember(app, owner, gymId, branchId);
      expect((await sell(a, plan)).status).toBe(201);
      expect(errorOf(await sell(b, plan)).details).toEqual([
        { limit: 'activeMembers', max: 1, current: 1 },
      ]);
      expect((await sell(a, plan)).status).toBe(201);
      expect((await status()).usage).toEqual({ branches: 2, activeMembers: 1, staff: 2 });
    });

    it('never lets concurrent requests overshoot a limit', async () => {
      await putOn(await customTier({ maxBranches: 2 }));
      const branch = (name: string) => ({
        name,
        addressLine1: '1 Road',
        city: 'Pune',
        state: 'Maharashtra',
        postalCode: '411057',
      });
      // A transaction takes the last slot and holds it, uncommitted...
      let release = () => {};
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      let taken = () => {};
      const slotTaken = new Promise<void>((resolve) => {
        taken = resolve;
      });
      const holder = withTenant({ gymId, userId: owner.id }, async (db) => {
        await assertWithinLimit(db, gymId, 'branches', () => countActiveBranches(db, gymId));
        await db.gymBranch.create({
          data: { gymId, ...branch('Held'), countryCode: 'IN', timezone: 'Asia/Kolkata' },
        });
        taken();
        await held;
      });
      await slotTaken;
      // ...so a concurrent request must wait for it, then see the slot gone.
      let settled = false;
      const racing = post(owner, g('/branches'), branch('Racing')).then((res) => {
        settled = true;
        return res;
      });
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(settled).toBe(false);
      release();
      await holder;
      expect(errorOf(await racing).code).toBe('PLAN_LIMIT_REACHED');
    });

    it('gates reports, CSV, QR check-in and push by tier', async () => {
      await putOn('starter');
      expect((await get(owner, g('/reports/dashboard'))).status).toBe(200);
      const report = await get(owner, g('/reports/collections'));
      expect(errorOf(report).code).toBe('FEATURE_NOT_IN_PLAN');
      expect((await get(owner, g(`/check-ins/code?branchId=${branchId}`))).status).toBe(403);
      const person = await createUser(app);
      const code = createCheckInCodes(process.env['CHECK_IN_CODE_SECRET'] ?? '').issue(
        gymId,
        branchId,
      ).code;
      expect(errorOf(await post(person, '/api/v1/users/me/check-ins', { code })).code).toBe(
        'FEATURE_NOT_IN_PLAN',
      );

      const pushChannels = async () => {
        await withSystemTenant(gymId, (db) =>
          new Outbox().notify(db, {
            gymId,
            userId: person.id,
            content: { type: 'PT_SESSION_LOGGED', title: 't', body: 'b', data: {} },
          }),
        );
        return ownerPrisma.notificationDelivery.count({ where: { userId: person.id } });
      };
      expect(await pushChannels()).toBe(0);

      // Growth: reports and push, not CSV. The upgrade applies at once (paid last).
      await putOn('growth');
      expect((await get(owner, g('/reports/collections'))).status).toBe(200);
      expect(errorOf(await get(owner, g('/reports/collections?format=csv'))).code).toBe(
        'FEATURE_NOT_IN_PLAN',
      );
      expect(await pushChannels()).toBe(1);
    });
  });

  describe('invoices', () => {
    it('numbers invoices per financial year with GST, copies seller and buyer, notifies owners', async () => {
      const details = await request(app)
        .patch(g(''))
        .set('Authorization', owner.auth)
        .send({ legalName: 'Iron Temple Fitness LLP', gstin: '27AAPFU0939F1ZV' });
      expect(details.status).toBe(200);
      const first = await issue({
        planId: plans.get('growth'),
        billingCycle: 'MONTHLY',
        discountPaise: 4900,
        discountReason: 'Launch offer',
      });
      const second = await issue({ planId: plans.get('starter'), billingCycle: 'MONTHLY' });
      const year = financialYear(today);
      expect(first).toMatchObject({
        invoiceNo: `GC/${year}/00001`,
        status: 'OPEN',
        totalPaise: 245000,
        taxablePaise: 207627,
        gstPaise: 37373,
        // After the trial, without a gap.
        periodStart: addDays(today, 14),
        buyer: { name: 'Iron Temple Fitness LLP', gstin: '27AAPFU0939F1ZV' },
        seller: { name: 'GymConnect', gstin: null },
      });
      expect(second.invoiceNo).toBe(`GC/${year}/00002`);

      const mine = await ownerPrisma.notification.findMany({
        where: { userId: owner.id, type: 'PLATFORM_INVOICE' },
      });
      expect(mine).toHaveLength(2);
      const list = await get(owner, g('/billing/invoices?status=OPEN'));
      expect(list.body).toMatchObject({ meta: { total: 2 } });
      // Platform staff names stay on the admin side.
      expect(JSON.stringify(list.body)).not.toContain('issuedBy');
    });

    it('validates discounts, cycles, periods and archived tiers', async () => {
      const bad = async (body: Record<string, unknown>) =>
        errorOf(await post(admin, `/api/v1/admin/gyms/${gymId}/platform-invoices`, body)).code;
      const base = { planId: plans.get('starter'), billingCycle: 'MONTHLY' };
      expect(await bad({ ...base, discountPaise: 100 })).toBe('VALIDATION_ERROR');
      expect(await bad({ ...base, discountPaise: 99901, discountReason: 'too much' })).toBe(
        'DISCOUNT_TOO_LARGE',
      );
      expect(await bad({ ...base, periodStart: addDays(today, -32) })).toBe('INVALID_PERIOD_START');
      expect(await bad({ ...base, dueOn: addDays(today, -1) })).toBe('INVALID_DUE_DATE');
      const monthlyOnly = await customTier({ yearlyPricePaise: null });
      expect(await bad({ planId: plans.get(monthlyOnly), billingCycle: 'YEARLY' })).toBe(
        'CYCLE_NOT_OFFERED',
      );
      await request(app)
        .patch(`/api/v1/admin/platform-plans/${plans.get(monthlyOnly)}`)
        .set('Authorization', admin.auth)
        .send({ status: 'ARCHIVED' });
      expect(await bad({ planId: plans.get(monthlyOnly), billingCycle: 'MONTHLY' })).toBe(
        'PLATFORM_PLAN_ARCHIVED',
      );
    });

    it('records a payment once; voiding a paid invoice takes its access away', async () => {
      const invoice = await issue({
        planId: plans.get('starter'),
        billingCycle: 'MONTHLY',
        periodStart: today,
      });
      await pay(invoice.id);
      expect((await status()).plan.code).toBe('starter');
      const again = await post(admin, `/api/v1/admin/platform-invoices/${invoice.id}/payment`, {
        method: 'CASH',
      });
      expect(errorOf(again).code).toBe('INVOICE_NOT_OPEN');
      expect(
        await ownerPrisma.notification.count({
          where: { userId: owner.id, type: 'PLATFORM_PAYMENT' },
        }),
      ).toBe(1);

      const voided = await post(admin, `/api/v1/admin/platform-invoices/${invoice.id}/void`, {
        reason: 'Wrong gym',
      });
      expect(dataOf(voided)).toMatchObject({ status: 'VOID', voided: { reason: 'Wrong gym' } });
      expect(await status()).toMatchObject({ status: 'TRIAL', plan: { code: 'pro' } });
      const twice = await post(admin, `/api/v1/admin/platform-invoices/${invoice.id}/void`, {
        reason: 'Wrong gym',
      });
      expect(errorOf(twice).code).toBe('INVOICE_ALREADY_VOID');
    });

    it("keeps each gym's invoices to itself and admin routes to platform administrators", async () => {
      const invoice = await issue({ planId: plans.get('starter'), billingCycle: 'MONTHLY' });
      const other = await createUser(app);
      const { gymId: otherGym } = await createGym(app, other, 'Other Gym');
      const theirs = await get(other, `/api/v1/gyms/${otherGym}/billing/invoices/${invoice.id}`);
      expect(errorOf(theirs).code).toBe('PLATFORM_INVOICE_NOT_FOUND');
      expect((await get(other, g(`/billing/invoices/${invoice.id}`))).status).toBe(404);
      expect((await get(other, `/api/v1/gyms/${otherGym}/billing/invoices`)).body).toMatchObject({
        meta: { total: 0 },
      });

      for (const [method, path] of [
        ['get', '/api/v1/admin/platform-invoices'],
        ['get', `/api/v1/admin/gyms/${gymId}/billing`],
        ['post', `/api/v1/admin/platform-invoices/${invoice.id}/payment`],
        ['post', `/api/v1/admin/gyms/${gymId}/platform-invoices`],
        ['get', '/api/v1/admin/platform-plans'],
      ] as const) {
        const res = await request(app)[method](path).set('Authorization', owner.auth).send({});
        expect(errorOf(res).code, path).toBe('PLATFORM_ADMIN_ONLY');
      }
    });
  });

  describe('tier change requests', () => {
    it('allows one open request from the owner, refuses tiers the gym outgrew, and can be cancelled', async () => {
      const manager = await createUser(app);
      await addStaff(app, owner, gymId, manager, 'MANAGER');
      const body = { planId: plans.get('starter'), billingCycle: 'MONTHLY' };
      expect((await post(manager, g('/billing/plan-requests'), body)).status).toBe(403);

      await addBranch(app, owner, gymId, 'Baner');
      const small = await post(owner, g('/billing/plan-requests'), body);
      expect(errorOf(small)).toMatchObject({
        code: 'PLAN_TOO_SMALL',
        details: [{ limit: 'branches', max: 1, current: 2 }],
      });

      const growth = { planId: plans.get('growth'), billingCycle: 'MONTHLY', note: 'Need QR' };
      const created = await post(owner, g('/billing/plan-requests'), growth);
      expect(created.status).toBe(201);
      expect(errorOf(await post(owner, g('/billing/plan-requests'), growth)).code).toBe(
        'PLAN_REQUEST_OPEN',
      );
      const hidden = await customTier({});
      expect(
        errorOf(
          await post(owner, g('/billing/plan-requests'), {
            planId: plans.get(hidden),
            billingCycle: 'MONTHLY',
          }),
        ).code,
      ).toBe('PLATFORM_PLAN_NOT_FOUND');

      const id = (dataOf(created) as { id: string }).id;
      const cancel = await post(owner, g(`/billing/plan-requests/${id}/cancel`));
      expect(dataOf(cancel)).toMatchObject({ status: 'CANCELLED' });
      expect(errorOf(await post(owner, g(`/billing/plan-requests/${id}/cancel`))).code).toBe(
        'PLAN_REQUEST_CLOSED',
      );
      // Declining a closed one fails too; a new open one can be declined.
      const next = await post(owner, g('/billing/plan-requests'), growth);
      const nextId = (dataOf(next) as { id: string }).id;
      const declined = await post(admin, `/api/v1/admin/platform-plan-requests/${nextId}/decline`, {
        reason: 'Talk to sales first',
      });
      expect(dataOf(declined)).toMatchObject({
        status: 'DECLINED',
        declineReason: 'Talk to sales first',
      });
    });
  });

  describe('tier administration', () => {
    it('creates tiers, refuses duplicates, and moves the trial tier', async () => {
      const code = await customTier({ maxBranches: 1 });
      const dup = await post(admin, '/api/v1/admin/platform-plans', {
        code,
        name: 'Another',
        maxBranches: null,
        maxActiveMembers: null,
        maxStaff: null,
        monthlyPricePaise: 1,
      });
      expect(errorOf(dup).code).toBe('PLATFORM_PLAN_EXISTS');

      const patch = (planId: string | undefined, body: Record<string, unknown>) =>
        request(app)
          .patch(`/api/v1/admin/platform-plans/${planId}`)
          .set('Authorization', admin.auth)
          .send(body);
      const archivePro = await patch(plans.get('pro'), { status: 'ARCHIVED' });
      expect(errorOf(archivePro).code).toBe('TRIAL_PLAN_ARCHIVED');

      try {
        expect((await patch(plans.get('starter'), { isTrialDefault: true })).status).toBe(200);
        const other = await createUser(app);
        const { gymId: newGym } = await createGym(app, other, 'New Gym');
        const res = await get(other, `/api/v1/gyms/${newGym}/billing`);
        expect(dataOf(res)).toMatchObject({ status: 'TRIAL', plan: { code: 'starter' } });
        const all = await get(admin, '/api/v1/admin/platform-plans');
        const trialTiers = (all.body as { data: { code: string; isTrialDefault: boolean }[] }).data
          .filter((p) => p.isTrialDefault)
          .map((p) => p.code);
        expect(trialTiers).toEqual(['starter']);
      } finally {
        await patch(plans.get('pro'), { isTrialDefault: true });
      }
    });
  });

  describe('renewals and alerts (worker)', () => {
    const gym = () => ({ id: gymId, name: 'Iron Temple' });

    it('issues one renewal invoice before paid access ends, and never re-issues a voided one', async () => {
      // No trial left (it would otherwise give access after the paid month).
      await setTrial({ trialEndOn: addDays(today, -1) });
      const paid = await putOn('starter', addDays(today, -25));
      const renewals = () =>
        ownerPrisma.platformInvoice.findMany({ where: { gymId, autoRenewal: true } });

      await runGymBilling(gym(), today);
      await runGymBilling(gym(), today);
      const [renewal, ...rest] = await renewals();
      expect(rest).toHaveLength(0);
      expect(renewal).toMatchObject({
        status: 'OPEN',
        planName: 'Starter',
        billingCycle: 'MONTHLY',
        periodStart: new Date(`${addDays(paid.periodEnd, 1)}T00:00:00.000Z`),
        issuedById: null,
      });

      await post(admin, `/api/v1/admin/platform-invoices/${renewal?.id}/void`, {
        reason: 'Churning',
      });
      await runGymBilling(gym(), today);
      expect(await renewals()).toHaveLength(1);
    });

    it('sends a read-only gym no reminders or staff digests', async () => {
      // Next Monday, 10:00 in India: weekly digests are due.
      let monday = today;
      while (new Date(`${monday}T00:00:00Z`).getUTCDay() !== 1) monday = addDays(monday, 1);
      const now = new Date(`${monday}T04:30:00Z`);
      const other = await createUser(app);
      const { gymId: lapsed } = await createGym(app, other, 'Lapsed Gym');
      const lapse = await request(app)
        .patch(`/api/v1/admin/gyms/${lapsed}/billing`)
        .set('Authorization', admin.auth)
        .send({ trialEndOn: addDays(today, -1), graceDays: 0, reason: 'test' });
      expect(lapse.status).toBe(200);

      await runGymReminders({ id: gymId, name: 'Iron Temple' }, now);
      await runGymReminders({ id: lapsed, name: 'Lapsed Gym' }, now);
      const digests = await ownerPrisma.notification.findMany({
        where: { type: 'STAFF_DIGEST' },
        select: { gymId: true },
      });
      expect(digests).toEqual([{ gymId }]);
    });

    it('does not renew trials, and alerts owners once per milestone', async () => {
      await setTrial({ trialEndOn: addDays(today, 3) });
      await runGymBilling(gym(), today);
      await runGymBilling(gym(), today);
      expect(await ownerPrisma.platformInvoice.count({ where: { gymId } })).toBe(0);
      const alerts = await ownerPrisma.notification.findMany({
        where: { userId: owner.id, type: 'PLATFORM_BILLING_ALERT' },
      });
      expect(alerts).toHaveLength(1);
      expect(alerts[0]).toMatchObject({
        title: 'Your GymConnect trial ends in 3 days',
        dedupeKey: `billing:TRIAL_ENDING:${addDays(today, 3)}:3`,
      });

      await setTrial({ trialEndOn: addDays(today, -1), graceDays: 0 });
      await runGymBilling(gym(), today);
      expect(
        await ownerPrisma.notification.count({
          where: { userId: owner.id, dedupeKey: { startsWith: 'billing:READ_ONLY:' } },
        }),
      ).toBe(1);
    });
  });
});
