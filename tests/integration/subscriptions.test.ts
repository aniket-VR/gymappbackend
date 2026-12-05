import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { disconnectDatabase } from '../../src/config/database.js';
import { withTenant } from '../../src/config/tenancy.js';
import { addDays, fromCalendarDate, planEndDate, todayIn } from '../../src/utils/dates.js';
import { captureEmails, dataOf, errorOf } from '../setup/auth-helpers.js';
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
const today = () => todayIn('Asia/Kolkata'); // the default branch time zone

interface SubBody {
  id: string;
  status: string;
  startDate: string;
  endDate: string;
  baseEndDate: string;
  admissionFeePaise: number;
  totalPaise: number;
  freeze: { daysUsed: number; countUsed: number };
  freezes: { id: string; startDate: string; endDate: string; days: number }[];
}

describe.skipIf(!databaseReachable)('subscriptions (real PostgreSQL)', () => {
  let owner: TestUser;
  let gymId: string;
  let mainBranch: string;
  let memberId: string;
  let planId: string; // 1 month, Rs 1,000, admission Rs 500 (incl. 18% GST), freeze 10 days x2

  const sell = (actor: TestUser, body: Record<string, unknown>, member = memberId) =>
    request(app)
      .post(`/api/v1/gyms/${gymId}/members/${member}/subscriptions`)
      .set('Authorization', actor.auth)
      .send(body);
  const subUrl = (id: string, suffix = '') => `/api/v1/gyms/${gymId}/subscriptions/${id}${suffix}`;
  const asSub = (res: request.Response) => dataOf(res) as unknown as SubBody;
  const get = async (id: string) =>
    asSub(await request(app).get(subUrl(id)).set('Authorization', owner.auth));
  const freeze = (id: string, body: Record<string, unknown>, actor = owner) =>
    request(app).post(subUrl(id, '/freezes')).set('Authorization', actor.auth).send(body);

  beforeEach(async () => {
    await resetDatabase();
    captureEmails();
    owner = await createUser(app);
    ({ gymId, branchId: mainBranch } = await createGym(app, owner));
    memberId = await createMember(app, owner, gymId, mainBranch);
    planId = await createPlan(app, owner, gymId, {
      name: 'Monthly',
      pricePaise: 100000,
      admissionFeePaise: 50000,
      gstRateBps: 1800,
      freezeDaysAllowed: 10,
      freezeCountAllowed: 2,
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await disconnectDatabase();
  });

  it('sells a plan from today, with the admission fee on the first subscription only', async () => {
    const first = await sell(owner, { planId });
    expect(first.status).toBe(201);
    const end = planEndDate(today(), 1, 'MONTH');
    expect(dataOf(first)).toMatchObject({
      planName: 'Monthly',
      status: 'ACTIVE',
      startDate: today(),
      endDate: end,
      baseEndDate: end,
      pricePaise: 100000,
      admissionFeePaise: 50000,
      totalPaise: 150000,
      gstRateBps: 1800,
      taxBreakdown: { basePaise: 127119, gstPaise: 22881 },
      freeze: { daysAllowed: 10, countAllowed: 2, daysUsed: 0, countUsed: 0 },
    });

    // Renewal: no start date -> the day after the current one ends; no admission fee again.
    const renewal = await sell(owner, { planId });
    expect(dataOf(renewal)).toMatchObject({
      status: 'UPCOMING',
      startDate: addDays(end, 1),
      admissionFeePaise: 0,
      totalPaise: 100000,
    });

    const member = await request(app)
      .get(`/api/v1/gyms/${gymId}/members/${memberId}`)
      .set('Authorization', owner.auth);
    expect(dataOf(member)).toMatchObject({
      membership: { status: 'ACTIVE', subscriptionId: asSub(first).id, endDate: end },
    });
    const list = await request(app)
      .get(`/api/v1/gyms/${gymId}/members/${memberId}/subscriptions`)
      .set('Authorization', owner.auth);
    expect((list.body as { data: SubBody[] }).data.map((s) => s.status)).toEqual([
      'UPCOMING',
      'ACTIVE',
    ]);
  });

  it('never lets two live subscriptions overlap, even when sold concurrently', async () => {
    // Renewals sold at the same moment queue up one after another (the member row is locked).
    const sales = await Promise.all([1, 2, 3, 4].map(() => sell(owner, { planId })));
    expect(sales.map((res) => res.status)).toEqual([201, 201, 201, 201]);
    const subs = sales.map(asSub).sort((x, y) => (x.startDate < y.startDate ? -1 : 1));
    expect(subs[0]!.startDate).toBe(today());
    for (let i = 1; i < subs.length; i++) {
      expect(subs[i]!.startDate).toBe(addDays(subs[i - 1]!.endDate, 1));
    }

    const clash = await sell(owner, { planId, startDate: addDays(today(), 3) });
    expect(clash.status).toBe(409);
    expect(errorOf(clash).code).toBe('SUBSCRIPTION_OVERLAP');
  });

  it('copies the plan terms, so later plan edits do not change sold subscriptions', async () => {
    const sub = asSub(await sell(owner, { planId }));
    await request(app)
      .patch(`/api/v1/gyms/${gymId}/plans/${planId}`)
      .set('Authorization', owner.auth)
      .send({ pricePaise: 999900, durationValue: 12, name: 'Renamed' });
    expect(await get(sub.id)).toMatchObject({
      planName: 'Monthly',
      totalPaise: 150000,
      endDate: sub.endDate,
    });
  });

  it('checks the plan, the selling branch and the start date', async () => {
    const baner = await addBranch(app, owner, gymId, 'Baner');
    const banerPlan = await createPlan(app, owner, gymId, { branchIds: [baner] });
    const wrongBranch = await sell(owner, { planId: banerPlan });
    expect(errorOf(wrongBranch).code).toBe('PLAN_NOT_VALID_AT_BRANCH');
    expect((await sell(owner, { planId: banerPlan, branchId: baner })).status).toBe(201);

    const archived = await createPlan(app, owner, gymId);
    await request(app)
      .patch(`/api/v1/gyms/${gymId}/plans/${archived}`)
      .set('Authorization', owner.auth)
      .send({ status: 'ARCHIVED' });
    const other = await createMember(app, owner, gymId, mainBranch);
    expect(errorOf(await sell(owner, { planId: archived }, other)).code).toBe('PLAN_ARCHIVED');

    const otherOwner = await createUser(app);
    const otherGym = await createGym(app, otherOwner, 'Other Gym');
    const foreignPlan = await createPlan(app, otherOwner, otherGym.gymId);
    expect(errorOf(await sell(owner, { planId: foreignPlan }, other)).code).toBe('PLAN_NOT_FOUND');

    for (const startDate of [addDays(today(), 181), addDays(today(), -366)]) {
      expect((await sell(owner, { planId, startDate }, other)).status).toBe(400);
    }
    // Back-dated sales within the window are allowed (e.g. recording paper records).
    const old = await sell(owner, { planId, startDate: addDays(today(), -100) }, other);
    expect(asSub(old).status).toBe('EXPIRED');
  });

  it('caps discounts for receptionists and requires a reason', async () => {
    const reception = await createUser(app);
    await addStaff(app, owner, gymId, reception, 'RECEPTIONIST');
    // 10% of Rs 1,500 = Rs 150 is fine; Rs 150.01 is not.
    const tooMuch = await sell(reception, {
      planId,
      discountPaise: 15001,
      discountReason: 'Promo',
    });
    expect(tooMuch.status).toBe(403);
    expect(errorOf(tooMuch).code).toBe('DISCOUNT_NOT_ALLOWED');
    const ok = await sell(reception, { planId, discountPaise: 15000, discountReason: 'Promo' });
    expect(dataOf(ok)).toMatchObject({
      discountPaise: 15000,
      totalPaise: 135000,
      discountReason: 'Promo',
    });

    const other = await createMember(app, owner, gymId, mainBranch);
    expect((await sell(owner, { planId, discountPaise: 100 }, other)).status).toBe(400); // no reason
    expect(
      (await sell(owner, { planId, discountPaise: 150001, discountReason: 'x' }, other)).status,
    ).toBe(400); // more than the amount
    const free = await sell(
      owner,
      { planId, discountPaise: 150000, discountReason: 'Prize' },
      other,
    );
    expect(dataOf(free)).toMatchObject({ totalPaise: 0 });
  });

  it('lets only OWNER and MANAGER cancel; cancelled dates can be resold', async () => {
    const sub = asSub(await sell(owner, { planId }));
    const reception = await createUser(app);
    await addStaff(app, owner, gymId, reception, 'RECEPTIONIST');
    const denied = await request(app)
      .post(subUrl(sub.id, '/cancel'))
      .set('Authorization', reception.auth)
      .send({ reason: 'x' });
    expect(denied.status).toBe(403);

    const cancelled = await request(app)
      .post(subUrl(sub.id, '/cancel'))
      .set('Authorization', owner.auth)
      .send({ reason: 'Moved away' });
    expect(dataOf(cancelled)).toMatchObject({ status: 'CANCELLED', cancelReason: 'Moved away' });
    expect(
      errorOf(
        await request(app)
          .post(subUrl(sub.id, '/cancel'))
          .set('Authorization', owner.auth)
          .send({ reason: 'x' }),
      ).code,
    ).toBe('SUBSCRIPTION_CANCELLED');
    expect(errorOf(await freeze(sub.id, { days: 1 })).code).toBe('SUBSCRIPTION_CANCELLED');

    // The same dates can be sold again; the admission fee is due again (no live subscription).
    const resold = await sell(owner, { planId });
    expect(dataOf(resold)).toMatchObject({ startDate: today(), admissionFeePaise: 50000 });
  });

  describe('freezes', () => {
    it('freezes within the allowance, extending the subscription and queued renewals', async () => {
      const sub = asSub(await sell(owner, { planId }));
      const renewal = asSub(await sell(owner, { planId }));

      const frozen = await freeze(sub.id, { days: 3, reason: 'Travelling' });
      expect(frozen.status).toBe(201);
      expect(dataOf(frozen)).toMatchObject({
        status: 'FROZEN',
        baseEndDate: sub.endDate,
        endDate: addDays(sub.endDate, 3),
        freeze: { daysUsed: 3, countUsed: 1 },
        freezes: [
          { startDate: today(), endDate: addDays(today(), 2), days: 3, reason: 'Travelling' },
        ],
      });
      const moved = await get(renewal.id);
      expect([moved.startDate, moved.endDate]).toEqual([
        addDays(renewal.startDate, 3),
        addDays(renewal.endDate, 3),
      ]);

      // Allowance: 10 days, 2 freezes.
      expect(errorOf(await freeze(sub.id, { startDate: addDays(today(), 5), days: 8 })).code).toBe(
        'FREEZE_ALLOWANCE_EXCEEDED',
      );
      expect(errorOf(await freeze(sub.id, { startDate: addDays(today(), 1), days: 2 })).code).toBe(
        'FREEZE_OVERLAP',
      );
      expect((await freeze(sub.id, { startDate: addDays(today(), 5), days: 7 })).status).toBe(201);
      expect(errorOf(await freeze(sub.id, { startDate: addDays(today(), 20), days: 1 })).code).toBe(
        'FREEZE_ALLOWANCE_EXCEEDED',
      );
    });

    it('refuses freezes the plan or dates do not allow', async () => {
      const noFreezePlan = await createPlan(app, owner, gymId);
      const other = await createMember(app, owner, gymId, mainBranch);
      const plain = asSub(await sell(owner, { planId: noFreezePlan }, other));
      expect(errorOf(await freeze(plain.id, { days: 1 })).code).toBe('FREEZE_NOT_ALLOWED');

      const sub = asSub(await sell(owner, { planId }));
      expect((await freeze(sub.id, { startDate: addDays(today(), -1), days: 1 })).status).toBe(400);
      expect((await freeze(sub.id, { startDate: addDays(sub.endDate, 1), days: 1 })).status).toBe(
        400,
      );
      const upcoming = asSub(await sell(owner, { planId }));
      expect(errorOf(await freeze(upcoming.id, { days: 1 })).code).toBe('SUBSCRIPTION_NOT_STARTED');
    });

    it('ends a freeze early and gives the unused days back', async () => {
      const sub = asSub(await sell(owner, { planId }));
      const renewal = asSub(await sell(owner, { planId }));

      // A freeze that has not started yet (or starts today) is removed entirely.
      const scheduled = asSub(await freeze(sub.id, { startDate: addDays(today(), 2), days: 4 }));
      const removed = await request(app)
        .delete(subUrl(sub.id, `/freezes/${scheduled.freezes[0]!.id}`))
        .set('Authorization', owner.auth);
      expect(removed.status).toBe(200);
      expect(dataOf(removed)).toMatchObject({
        endDate: sub.endDate,
        freezes: [],
        freeze: { daysUsed: 0 },
      });
      expect((await get(renewal.id)).startDate).toBe(renewal.startDate);

      // A running freeze (moved into the past directly in the database) ends yesterday.
      const running = asSub(await freeze(sub.id, { days: 5 }));
      const freezeId = running.freezes[0]!.id;
      await withTenant({ gymId, userId: owner.id }, (db) =>
        db.subscriptionFreeze.update({
          where: { id: freezeId },
          data: {
            startDate: fromCalendarDate(addDays(today(), -2)),
            endDate: fromCalendarDate(addDays(today(), 2)),
          },
        }),
      );
      const ended = await request(app)
        .delete(subUrl(sub.id, `/freezes/${freezeId}`))
        .set('Authorization', owner.auth);
      expect(dataOf(ended)).toMatchObject({
        status: 'ACTIVE',
        endDate: addDays(sub.endDate, 2), // 2 of the 5 days were used
        freeze: { daysUsed: 2, countUsed: 1 },
        freezes: [{ startDate: addDays(today(), -2), endDate: addDays(today(), -1), days: 2 }],
      });
      expect((await get(renewal.id)).startDate).toBe(addDays(renewal.startDate, 2));

      expect(
        errorOf(
          await request(app)
            .delete(subUrl(sub.id, `/freezes/${freezeId}`))
            .set('Authorization', owner.auth),
        ).code,
      ).toBe('FREEZE_ALREADY_ENDED');
    });
  });

  it('confines branch-restricted staff to their branches', async () => {
    const baner = await addBranch(app, owner, gymId, 'Baner');
    const sub = asSub(await sell(owner, { planId })); // member's home branch: main
    const reception = await createUser(app);
    await addStaff(app, owner, gymId, reception, 'RECEPTIONIST', [baner]);

    expect(
      (await request(app).get(subUrl(sub.id)).set('Authorization', reception.auth)).status,
    ).toBe(404);
    expect((await freeze(sub.id, { days: 1 }, reception)).status).toBe(404);

    // A Baner member cannot be sold a plan at the main branch by Baner staff.
    const banerMember = await createMember(app, owner, gymId, baner);
    const res = await sell(reception, { planId, branchId: mainBranch }, banerMember);
    expect(errorOf(res).code).toBe('BRANCH_RESTRICTED');
    expect((await sell(reception, { planId }, banerMember)).status).toBe(201);
  });
});
