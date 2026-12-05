import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { disconnectDatabase } from '../../src/config/database.js';
import { createCheckInCodes } from '../../src/modules/attendance/check-in-codes.js';
import { addDays, fromCalendarDate, todayIn } from '../../src/utils/dates.js';
import { captureEmails, dataOf, errorOf } from '../setup/auth-helpers.js';
import { databaseReachable, ownerPrisma, resetDatabase } from '../setup/db.js';
import {
  addBranch,
  addStaff,
  addTrainer,
  createGym,
  createMember,
  createPlan,
  createUser,
  type TestUser,
} from '../setup/gym-helpers.js';

const app = createApp();
const today = () => todayIn('Asia/Kolkata');

interface CheckInBody {
  id: string;
  method: string;
  subscriptionId: string | null;
  voided: boolean;
}

describe.skipIf(!databaseReachable)('attendance (real PostgreSQL)', () => {
  let owner: TestUser;
  let reception: TestUser;
  let gymId: string;
  let mainBranch: string;
  let memberId: string;
  let planId: string;
  let subscriptionId: string;

  const g = (path: string) => `/api/v1/gyms/${gymId}${path}`;
  const checkIn = (actor: TestUser, body: Record<string, unknown>) =>
    request(app).post(g('/check-ins')).set('Authorization', actor.auth).send(body);
  const sell = async (member: string, body: Record<string, unknown>) => {
    const res = await request(app)
      .post(g(`/members/${member}/subscriptions`))
      .set('Authorization', owner.auth)
      .send(body);
    expect(res.status).toBe(201);
    return (dataOf(res) as { id: string }).id;
  };
  const details = (res: request.Response) =>
    (res.body as { error: { details: { canOverride: boolean }[] } }).error.details[0];
  /** A past visit counted against a subscription, written directly. */
  const pastVisit = (member: string, subscription: string, daysAgo: number) =>
    ownerPrisma.checkIn.create({
      data: {
        gymId,
        memberId: member,
        branchId: mainBranch,
        subscriptionId: subscription,
        visitDate: fromCalendarDate(addDays(today(), -daysAgo)),
        method: 'DESK',
      },
    });
  /** A user linked (by email) to a new member of this gym. */
  const linkedMember = async () => {
    const person = await createUser(app);
    const id = await createMember(app, owner, gymId, mainBranch, { email: person.email });
    const link = await request(app)
      .post(g(`/members/${id}/account-link`))
      .set('Authorization', owner.auth);
    expect(link.status).toBe(200);
    return { person, id };
  };
  const qrCode = async (actor: TestUser, branchId = mainBranch) => {
    const res = await request(app)
      .get(g(`/check-ins/code?branchId=${branchId}`))
      .set('Authorization', actor.auth);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    return (dataOf(res) as { code: string }).code;
  };
  const selfCheckIn = (person: TestUser, code: string) =>
    request(app)
      .post('/api/v1/users/me/check-ins')
      .set('Authorization', person.auth)
      .send({ code });

  beforeEach(async () => {
    await resetDatabase();
    captureEmails();
    owner = await createUser(app);
    ({ gymId, branchId: mainBranch } = await createGym(app, owner));
    reception = await createUser(app);
    await addStaff(app, owner, gymId, reception, 'RECEPTIONIST');
    memberId = await createMember(app, owner, gymId, mainBranch);
    planId = await createPlan(app, owner, gymId);
    subscriptionId = await sell(memberId, { planId });
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await disconnectDatabase();
  });

  describe('front desk', () => {
    it('checks a member in once a day, counted against their subscription', async () => {
      const res = await checkIn(reception, { memberId, branchId: mainBranch });
      expect(res.status).toBe(201);
      expect(dataOf(res)).toMatchObject({
        memberId,
        branchId: mainBranch,
        subscriptionId,
        visitDate: today(),
        method: 'DESK',
        recordedBy: { userId: reception.id },
        override: null,
        voided: false,
      });
      expect(errorOf(await checkIn(owner, { memberId, branchId: mainBranch })).code).toBe(
        'ALREADY_CHECKED_IN',
      );
      const sub = await request(app)
        .get(g(`/subscriptions/${subscriptionId}`))
        .set('Authorization', owner.auth);
      expect(dataOf(sub)).toMatchObject({ sessionsUsed: 1, allowedBranchIds: [] });
      const list = await request(app)
        .get(g(`/check-ins?from=${today()}&to=${today()}`))
        .set('Authorization', reception.auth);
      expect(list.body).toMatchObject({ meta: { total: 1 }, data: [{ memberId }] });
    });

    it('refuses invalid memberships; only OWNER/MANAGER may override, with a reason', async () => {
      const nobody = await createMember(app, owner, gymId, mainBranch);
      const refused = await checkIn(reception, { memberId: nobody, branchId: mainBranch });
      expect(refused.status).toBe(409);
      expect(errorOf(refused).code).toBe('NO_MEMBERSHIP');
      expect(details(refused)).toEqual({ refusal: 'NO_MEMBERSHIP', canOverride: false });
      expect(details(await checkIn(owner, { memberId: nobody, branchId: mainBranch }))).toEqual({
        refusal: 'NO_MEMBERSHIP',
        canOverride: true,
      });

      const denied = await checkIn(reception, {
        memberId: nobody,
        branchId: mainBranch,
        overrideReason: 'Paid in cash',
      });
      expect(errorOf(denied).code).toBe('OVERRIDE_NOT_ALLOWED');
      const overridden = await checkIn(owner, {
        memberId: nobody,
        branchId: mainBranch,
        overrideReason: 'Paid in cash',
      });
      expect(overridden.status).toBe(201);
      expect(dataOf(overridden)).toMatchObject({
        subscriptionId: null,
        override: { refusal: 'NO_MEMBERSHIP', reason: 'Paid in cash' },
      });

      // A valid member's check-in ignores an unneeded override reason.
      const valid = await checkIn(owner, {
        memberId,
        branchId: mainBranch,
        overrideReason: 'Not needed',
      });
      expect(dataOf(valid)).toMatchObject({ override: null, subscriptionId });
    });

    it('tells expired, upcoming and frozen memberships apart', async () => {
      const dayPlan = await createPlan(app, owner, gymId, {
        durationValue: 1,
        durationUnit: 'DAY',
      });
      const expired = await createMember(app, owner, gymId, mainBranch);
      await sell(expired, { planId: dayPlan, startDate: addDays(today(), -10) });
      expect(errorOf(await checkIn(owner, { memberId: expired, branchId: mainBranch })).code).toBe(
        'MEMBERSHIP_EXPIRED',
      );

      const upcoming = await createMember(app, owner, gymId, mainBranch);
      await sell(upcoming, { planId, startDate: addDays(today(), 3) });
      expect(errorOf(await checkIn(owner, { memberId: upcoming, branchId: mainBranch })).code).toBe(
        'MEMBERSHIP_UPCOMING',
      );

      const freezable = await createPlan(app, owner, gymId, {
        freezeDaysAllowed: 5,
        freezeCountAllowed: 1,
      });
      const frozen = await createMember(app, owner, gymId, mainBranch);
      const frozenSub = await sell(frozen, { planId: freezable });
      await request(app)
        .post(g(`/subscriptions/${frozenSub}/freezes`))
        .set('Authorization', owner.auth)
        .send({ days: 2 });
      const res = await checkIn(owner, { memberId: frozen, branchId: mainBranch });
      expect(errorOf(res).code).toBe('MEMBERSHIP_FROZEN');
      // An override on a frozen day counts against the frozen subscription.
      const overridden = await checkIn(owner, {
        memberId: frozen,
        branchId: mainBranch,
        overrideReason: 'Came anyway',
      });
      expect(dataOf(overridden)).toMatchObject({
        subscriptionId: frozenSub,
        override: { refusal: 'MEMBERSHIP_FROZEN' },
      });
    });

    it("enforces the plan's branch limit as sold, not as edited later", async () => {
      const baner = await addBranch(app, owner, gymId, 'Baner');
      const mainOnly = await createPlan(app, owner, gymId, { branchIds: [mainBranch] });
      const member = await createMember(app, owner, gymId, mainBranch);
      const sub = await sell(member, { planId: mainOnly });
      const subRes = await request(app)
        .get(g(`/subscriptions/${sub}`))
        .set('Authorization', owner.auth);
      expect(dataOf(subRes)).toMatchObject({ allowedBranchIds: [mainBranch] });

      // Editing the plan afterwards changes future sales only.
      await request(app)
        .patch(g(`/plans/${mainOnly}`))
        .set('Authorization', owner.auth)
        .send({ branchIds: [baner] });
      expect(errorOf(await checkIn(owner, { memberId: member, branchId: baner })).code).toBe(
        'BRANCH_NOT_INCLUDED',
      );
      expect((await checkIn(owner, { memberId: member, branchId: mainBranch })).status).toBe(201);
    });

    it('enforces the session limit; voided visits do not count', async () => {
      const limited = await createPlan(app, owner, gymId, { sessionLimit: 2 });
      const member = await createMember(app, owner, gymId, mainBranch);
      const sub = await sell(member, { planId: limited, startDate: addDays(today(), -5) });
      await pastVisit(member, sub, 2);
      const yesterday = await pastVisit(member, sub, 1);

      const res = await checkIn(owner, { memberId: member, branchId: mainBranch });
      expect(errorOf(res).code).toBe('SESSION_LIMIT_REACHED');
      const eligibility = await request(app)
        .get(g(`/check-ins/eligibility?memberId=${member}&branchId=${mainBranch}`))
        .set('Authorization', reception.auth);
      expect(dataOf(eligibility)).toMatchObject({
        allowed: false,
        refusal: 'SESSION_LIMIT_REACHED',
        canOverride: false, // reception
        membership: { subscriptionId: sub, sessionLimit: 2, sessionsUsed: 2 },
      });

      await request(app)
        .post(g(`/check-ins/${yesterday.id}/void`))
        .set('Authorization', owner.auth)
        .send({ reason: 'Wrong member' });
      expect((await checkIn(reception, { memberId: member, branchId: mainBranch })).status).toBe(
        201,
      );
    });

    it('never lets an archived member in, even with an override', async () => {
      const member = await createMember(app, owner, gymId, mainBranch);
      await request(app)
        .patch(g(`/members/${member}`))
        .set('Authorization', owner.auth)
        .send({ status: 'ARCHIVED' });
      const res = await checkIn(owner, {
        memberId: member,
        branchId: mainBranch,
        overrideReason: 'Please',
      });
      expect(errorOf(res).code).toBe('MEMBER_ARCHIVED');
      expect(details(res)).toEqual({ refusal: 'MEMBER_ARCHIVED', canOverride: false });
    });

    it('records exactly one check-in under concurrent requests', async () => {
      const results = await Promise.all(
        [owner, reception, owner, reception].map((actor) =>
          checkIn(actor, { memberId, branchId: mainBranch }),
        ),
      );
      expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409, 409]);
      // Serialized on the member row: the losers get the specific answer, not a raw conflict.
      expect(results.filter((r) => r.status === 409).map((r) => errorOf(r).code)).toEqual([
        'ALREADY_CHECKED_IN',
        'ALREADY_CHECKED_IN',
        'ALREADY_CHECKED_IN',
      ]);
    });

    it('shows eligibility, including an existing check-in', async () => {
      const url = g(`/check-ins/eligibility?memberId=${memberId}&branchId=${mainBranch}`);
      const before = await request(app).get(url).set('Authorization', reception.auth);
      expect(dataOf(before)).toMatchObject({
        allowed: true,
        refusal: null,
        alreadyCheckedIn: null,
        visitDate: today(),
        membership: { subscriptionId, status: 'ACTIVE', sessionLimit: null, sessionsUsed: 0 },
      });
      await checkIn(reception, { memberId, branchId: mainBranch });
      const after = await request(app).get(url).set('Authorization', reception.auth);
      expect(dataOf(after)).toMatchObject({
        allowed: false,
        alreadyCheckedIn: { memberId },
        membership: { sessionsUsed: 1 },
      });
    });
  });

  describe('voiding and access', () => {
    it('lets OWNER/MANAGER void a check-in, once', async () => {
      const created = dataOf(
        await checkIn(reception, { memberId, branchId: mainBranch }),
      ) as unknown as CheckInBody;
      const url = g(`/check-ins/${created.id}/void`);
      expect(
        (await request(app).post(url).set('Authorization', reception.auth).send({ reason: 'x' }))
          .status,
      ).toBe(403);
      const voided = await request(app)
        .post(url)
        .set('Authorization', owner.auth)
        .send({ reason: 'Wrong member' });
      expect(dataOf(voided)).toMatchObject({ voided: true, voidReason: 'Wrong member' });
      expect(
        errorOf(await request(app).post(url).set('Authorization', owner.auth).send({ reason: 'x' }))
          .code,
      ).toBe('CHECK_IN_ALREADY_VOIDED');

      // Voided: the member may check in again, and lists hide it unless asked.
      expect((await checkIn(reception, { memberId, branchId: mainBranch })).status).toBe(201);
      const live = await request(app).get(g('/check-ins')).set('Authorization', owner.auth);
      expect(live.body).toMatchObject({ meta: { total: 1 } });
      const voidedList = await request(app)
        .get(g('/check-ins?status=VOIDED'))
        .set('Authorization', owner.auth);
      expect(voidedList.body).toMatchObject({ meta: { total: 1 }, data: [{ id: created.id }] });
    });

    it("keeps branch-restricted staff to their own branches' check-ins", async () => {
      const baner = await addBranch(app, owner, gymId, 'Baner');
      const banerDesk = await createUser(app);
      await addStaff(app, owner, gymId, banerDesk, 'MANAGER', [baner]);
      const atMain = dataOf(
        await checkIn(owner, { memberId, branchId: mainBranch }),
      ) as unknown as CheckInBody;

      expect(errorOf(await checkIn(banerDesk, { memberId, branchId: mainBranch })).code).toBe(
        'BRANCH_RESTRICTED',
      );
      // A Main member is not visible to Baner staff (front desk or QR handles them).
      const banerCheckIn = await checkIn(banerDesk, { memberId, branchId: baner });
      expect(errorOf(banerCheckIn).code).toBe('MEMBER_NOT_FOUND');
      const list = await request(app).get(g('/check-ins')).set('Authorization', banerDesk.auth);
      expect(list.body).toMatchObject({ meta: { total: 0 } });
      for (const [method, url] of [
        ['get', g(`/check-ins/${atMain.id}`)],
        ['post', g(`/check-ins/${atMain.id}/void`)],
      ] as const) {
        const res = await request(app)
          [method](url)
          .set('Authorization', banerDesk.auth)
          .send({ reason: 'x' });
        expect(errorOf(res).code).toBe('CHECK_IN_NOT_FOUND');
      }
      const code = await request(app)
        .get(g(`/check-ins/code?branchId=${mainBranch}`))
        .set('Authorization', banerDesk.auth);
      expect(errorOf(code).code).toBe('BRANCH_RESTRICTED');
      const eligibility = await request(app)
        .get(g(`/check-ins/eligibility?memberId=${memberId}&branchId=${mainBranch}`))
        .set('Authorization', banerDesk.auth);
      expect(errorOf(eligibility).code).toBe('BRANCH_RESTRICTED');
    });

    it('gives trainers no access to attendance', async () => {
      const trainer = await addTrainer(app, owner, gymId);
      expect(
        (await request(app).get(g('/check-ins')).set('Authorization', trainer.user.auth)).status,
      ).toBe(403);
      expect((await checkIn(trainer.user, { memberId, branchId: mainBranch })).status).toBe(403);
      expect(
        (
          await request(app)
            .get(g(`/check-ins/code?branchId=${mainBranch}`))
            .set('Authorization', trainer.user.auth)
        ).status,
      ).toBe(403);
    });
  });

  describe('QR self check-in', () => {
    it("checks the member in at the code's branch, once a day", async () => {
      const { person, id } = await linkedMember();
      const sub = await sell(id, { planId });
      const code = await qrCode(reception);

      const res = await selfCheckIn(person, code);
      expect(res.status).toBe(201);
      expect(dataOf(res)).toMatchObject({
        memberId: id,
        gymName: 'Iron Temple',
        branchName: 'Main Branch',
        visitDate: today(),
        method: 'QR',
        membership: { status: 'ACTIVE', sessionsUsed: 1 },
      });
      expect(errorOf(await selfCheckIn(person, code)).code).toBe('ALREADY_CHECKED_IN');
      // The desk sees it, recorded by the member's own account.
      const list = await request(app)
        .get(g(`/check-ins?memberId=${id}`))
        .set('Authorization', owner.auth);
      expect(list.body).toMatchObject({
        data: [{ method: 'QR', subscriptionId: sub, recordedBy: { userId: person.id } }],
      });
      expect(errorOf(await checkIn(owner, { memberId: id, branchId: mainBranch })).code).toBe(
        'ALREADY_CHECKED_IN',
      );
    });

    it('rejects expired, forged and edited codes', async () => {
      const { person, id } = await linkedMember();
      await sell(id, { planId });
      const secret = process.env['CHECK_IN_CODE_SECRET'] ?? '';
      const old = createCheckInCodes(secret).issue(
        gymId,
        mainBranch,
        new Date(Date.now() - 120_000),
      );
      const forged = createCheckInCodes('f'.repeat(40)).issue(gymId, mainBranch);
      const fresh = await qrCode(reception);
      const otherBranch = await addBranch(app, owner, gymId, 'Baner');
      for (const code of [old.code, forged.code, fresh.replace(mainBranch, otherBranch), 'hello']) {
        const res = await selfCheckIn(person, code);
        expect({ code, status: res.status, error: errorOf(res).code }).toEqual({
          code,
          status: 400,
          error: 'INVALID_CHECK_IN_CODE',
        });
      }
    });

    it('applies the same rules, without overrides', async () => {
      const { person } = await linkedMember(); // no subscription
      const res = await selfCheckIn(person, await qrCode(reception));
      expect(errorOf(res).code).toBe('NO_MEMBERSHIP');
      expect(details(res)).toEqual({ refusal: 'NO_MEMBERSHIP', canOverride: false });
    });

    it("only checks in the caller's own membership at the code's gym", async () => {
      const outsider = await createUser(app);
      const code = await qrCode(reception);
      expect(errorOf(await selfCheckIn(outsider, code)).code).toBe('NOT_A_MEMBER');

      // A member of another gym cannot use this gym's code to touch their own gym, or this one.
      const otherOwner = await createUser(app);
      const other = await createGym(app, otherOwner, 'Other Gym');
      const theirCode = await request(app)
        .get(`/api/v1/gyms/${other.gymId}/check-ins/code?branchId=${other.branchId}`)
        .set('Authorization', otherOwner.auth);
      const { person } = await linkedMember();
      expect(
        errorOf(await selfCheckIn(person, (dataOf(theirCode) as { code: string }).code)).code,
      ).toBe('NOT_A_MEMBER');
      // Codes for another gym's branch cannot be requested from this gym.
      const crossBranch = await request(app)
        .get(g(`/check-ins/code?branchId=${other.branchId}`))
        .set('Authorization', owner.auth);
      expect(crossBranch.status).toBe(404);
    });

    it('stops at inactive branches', async () => {
      const { person, id } = await linkedMember();
      await sell(id, { planId });
      const baner = await addBranch(app, owner, gymId, 'Baner');
      const code = await qrCode(owner, baner);
      await request(app)
        .patch(g(`/branches/${baner}`))
        .set('Authorization', owner.auth)
        .send({ isActive: false });
      expect(errorOf(await selfCheckIn(person, code)).code).toBe('BRANCH_INACTIVE');
      const again = await request(app)
        .get(g(`/check-ins/code?branchId=${baner}`))
        .set('Authorization', owner.auth);
      expect(errorOf(again).code).toBe('BRANCH_INACTIVE');
    });

    it("lists the member's own visits only", async () => {
      const { person, id } = await linkedMember();
      await sell(id, { planId });
      await selfCheckIn(person, await qrCode(reception));
      await checkIn(owner, { memberId, branchId: mainBranch }); // someone else's visit

      const mine = await request(app)
        .get('/api/v1/users/me/check-ins')
        .set('Authorization', person.auth);
      expect(mine.body).toMatchObject({
        meta: { total: 1 },
        data: [{ memberId: id, gymName: 'Iron Temple', method: 'QR' }],
      });
      expect(JSON.stringify(mine.body)).not.toContain('recordedBy');
      const memberships = await request(app)
        .get('/api/v1/users/me/memberships')
        .set('Authorization', person.auth);
      expect(memberships.body).toMatchObject({ data: [{ subscriptions: [{ sessionsUsed: 1 }] }] });

      const stranger = await createUser(app);
      const none = await request(app)
        .get('/api/v1/users/me/check-ins')
        .set('Authorization', stranger.auth);
      expect(none.body).toMatchObject({ meta: { total: 0 }, data: [] });
    });
  });
});
