import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { disconnectDatabase } from '../../src/config/database.js';
import { addDays, todayIn } from '../../src/utils/dates.js';
import { captureEmails, dataOf, errorOf } from '../setup/auth-helpers.js';
import { databaseReachable, resetDatabase } from '../setup/db.js';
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

interface CreditBody {
  id: string;
  status: string;
  sessionsUsed: number;
  sessionsLeft: number;
  trainer: { staffId: string };
  sessions: { id: string; voided: boolean; trainer: { staffId: string } }[];
}

describe.skipIf(!databaseReachable)('personal training (real PostgreSQL)', () => {
  let owner: TestUser;
  let gymId: string;
  let mainBranch: string;
  let memberId: string;
  let trainer: { user: TestUser; staffId: string };
  let packageId: string; // 10 sessions in 30 days, Rs 10,000 incl. 18% GST

  const g = (path: string) => `/api/v1/gyms/${gymId}${path}`;
  const asCredit = (res: request.Response) => dataOf(res) as unknown as CreditBody;
  const sell = (actor: TestUser, body: Record<string, unknown>, member = memberId) =>
    request(app)
      .post(g(`/members/${member}/pt-credits`))
      .set('Authorization', actor.auth)
      .send(body);
  const log = (actor: TestUser, creditId: string, body: Record<string, unknown> = {}) =>
    request(app)
      .post(g(`/pt-credits/${creditId}/sessions`))
      .set('Authorization', actor.auth)
      .send(body);
  const createPackage = async (body: Record<string, unknown>) => {
    const res = await request(app)
      .post(g('/pt-packages'))
      .set('Authorization', owner.auth)
      .send(body);
    expect(res.status).toBe(201);
    return (dataOf(res) as { id: string }).id;
  };
  const sellCredit = async (extra: Record<string, unknown> = {}, member = memberId) => {
    const res = await sell(owner, { packageId, trainerStaffId: trainer.staffId, ...extra }, member);
    expect(res.status).toBe(201);
    return asCredit(res);
  };

  beforeEach(async () => {
    await resetDatabase();
    captureEmails();
    owner = await createUser(app);
    ({ gymId, branchId: mainBranch } = await createGym(app, owner));
    memberId = await createMember(app, owner, gymId, mainBranch);
    trainer = await addTrainer(app, owner, gymId);
    packageId = await createPackage({
      name: '10 PT sessions',
      sessionCount: 10,
      validityDays: 30,
      pricePaise: 1000000,
      gstRateBps: 1800,
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await disconnectDatabase();
  });

  describe('catalog', () => {
    it('manages PT packages like plans', async () => {
      const res = await request(app)
        .get(g(`/pt-packages/${packageId}`))
        .set('Authorization', owner.auth);
      expect(dataOf(res)).toMatchObject({
        sessionCount: 10,
        validityDays: 30,
        taxBreakdown: { basePaise: 847458, gstPaise: 152542 },
      });
      const dup = await request(app)
        .post(g('/pt-packages'))
        .set('Authorization', owner.auth)
        .send({ name: '10 pt SESSIONS', sessionCount: 1, validityDays: 1, pricePaise: 1 });
      expect(errorOf(dup).code).toBe('PT_PACKAGE_NAME_TAKEN');

      const reception = await createUser(app);
      await addStaff(app, owner, gymId, reception, 'RECEPTIONIST');
      expect(
        (await request(app).get(g('/pt-packages')).set('Authorization', reception.auth)).status,
      ).toBe(200);
      const denied = await request(app)
        .post(g('/pt-packages'))
        .set('Authorization', reception.auth)
        .send({ name: 'X', sessionCount: 1, validityDays: 1, pricePaise: 1 });
      expect(denied.status).toBe(403);

      const baner = await addBranch(app, owner, gymId, 'Baner');
      const manager = await createUser(app);
      await addStaff(app, owner, gymId, manager, 'MANAGER', [baner]);
      const restricted = await request(app)
        .patch(g(`/pt-packages/${packageId}`))
        .set('Authorization', manager.auth)
        .send({ pricePaise: 1 });
      expect(errorOf(restricted).code).toBe('BRANCH_RESTRICTED');
    });
  });

  describe('selling', () => {
    it('sells a package with a trainer and a validity window', async () => {
      const res = await sell(owner, {
        packageId,
        trainerStaffId: trainer.staffId,
        discountPaise: 100000,
        discountReason: 'Launch offer',
      });
      expect(res.status).toBe(201);
      expect(dataOf(res)).toMatchObject({
        source: 'PACKAGE',
        name: '10 PT sessions',
        status: 'ACTIVE',
        trainer: { staffId: trainer.staffId },
        sessionsTotal: 10,
        sessionsLeft: 10,
        startDate: today(),
        endDate: addDays(today(), 29),
        pricePaise: 1000000,
        totalPaise: 900000,
      });
    });

    it('only sells with a real trainer who works at the branch', async () => {
      const reception = await createUser(app);
      const receptionStaff = await addStaff(app, owner, gymId, reception, 'RECEPTIONIST');
      expect(errorOf(await sell(owner, { packageId, trainerStaffId: receptionStaff })).code).toBe(
        'NOT_A_TRAINER',
      );

      const baner = await addBranch(app, owner, gymId, 'Baner');
      const banerTrainer = await addTrainer(app, owner, gymId, [baner]);
      expect(
        errorOf(await sell(owner, { packageId, trainerStaffId: banerTrainer.staffId })).code,
      ).toBe('TRAINER_NOT_AT_BRANCH');

      await request(app)
        .delete(g(`/staff/${trainer.staffId}`))
        .set('Authorization', owner.auth);
      expect(errorOf(await sell(owner, { packageId, trainerStaffId: trainer.staffId })).code).toBe(
        'INVALID_TRAINER',
      );

      const otherOwner = await createUser(app);
      const otherGym = await createGym(app, otherOwner, 'Other Gym');
      const foreign = await addTrainer(app, otherOwner, otherGym.gymId);
      expect(errorOf(await sell(owner, { packageId, trainerStaffId: foreign.staffId })).code).toBe(
        'INVALID_TRAINER',
      );
    });

    it('applies the same discount cap as subscriptions', async () => {
      const reception = await createUser(app);
      await addStaff(app, owner, gymId, reception, 'RECEPTIONIST');
      const res = await sell(reception, {
        packageId,
        trainerStaffId: trainer.staffId,
        discountPaise: 100001,
        discountReason: 'x',
      });
      expect(errorOf(res).code).toBe('DISCOUNT_NOT_ALLOWED');
    });
  });

  describe('sessions', () => {
    it('lets the trainer log their own sessions and nobody else but managers', async () => {
      const credit = await sellCredit();
      const logged = await log(trainer.user, credit.id, { notes: 'Legs' });
      expect(logged.status).toBe(201);
      expect(dataOf(logged)).toMatchObject({ sessionsUsed: 1, sessionsLeft: 9 });
      expect(dataOf(logged)).not.toHaveProperty('pricePaise'); // trainers do not see prices

      const otherTrainer = await addTrainer(app, owner, gymId);
      const reception = await createUser(app);
      await addStaff(app, owner, gymId, reception, 'RECEPTIONIST');
      for (const actor of [otherTrainer.user, reception]) {
        const res = await log(actor, credit.id);
        expect(res.status).toBe(404);
        expect(errorOf(res).code).toBe('PT_CREDIT_NOT_FOUND');
      }

      const manager = await createUser(app);
      await addStaff(app, owner, gymId, manager, 'MANAGER');
      const byManager = asCredit(await log(manager, credit.id));
      expect(byManager.sessionsUsed).toBe(2);
      expect(byManager.sessions[0]!.trainer.staffId).toBe(trainer.staffId);
    });

    it('checks session dates', async () => {
      const credit = await sellCredit();
      for (const sessionDate of [addDays(today(), 1), addDays(today(), -1)]) {
        // Future, or before the credit started today.
        expect((await log(trainer.user, credit.id, { sessionDate })).status).toBe(400);
      }
      const older = await sellCredit({ startDate: addDays(today(), -20) });
      expect(
        (await log(trainer.user, older.id, { sessionDate: addDays(today(), -7) })).status,
      ).toBe(201);
      expect(
        (await log(trainer.user, older.id, { sessionDate: addDays(today(), -8) })).status,
      ).toBe(400);
    });

    it('never overdraws a credit, even under concurrent logging', async () => {
      const small = await createPackage({
        name: '3 sessions',
        sessionCount: 3,
        validityDays: 30,
        pricePaise: 0,
      });
      const credit = await sellCredit({ packageId: small });
      const results = await Promise.all([1, 2, 3, 4, 5, 6].map(() => log(trainer.user, credit.id)));
      expect(results.filter((r) => r.status === 201)).toHaveLength(3);
      expect(results.filter((r) => r.status === 409).map((r) => errorOf(r).code)).toEqual([
        'NO_SESSIONS_LEFT',
        'NO_SESSIONS_LEFT',
        'NO_SESSIONS_LEFT',
      ]);
      const after = await request(app)
        .get(g(`/pt-credits/${credit.id}`))
        .set('Authorization', owner.auth);
      expect(dataOf(after)).toMatchObject({ status: 'USED_UP', sessionsUsed: 3, sessionsLeft: 0 });
      expect(asCredit(after).sessions).toHaveLength(3);
    });

    it("keeps branch-restricted managers out of other branches' members' PT", async () => {
      const credit = await sellCredit();
      const sessionId = asCredit(await log(trainer.user, credit.id)).sessions[0]!.id;
      const baner = await addBranch(app, owner, gymId, 'Baner');
      const manager = await createUser(app);
      await addStaff(app, owner, gymId, manager, 'MANAGER', [baner]);
      const c = g(`/pt-credits/${credit.id}`);
      const probes = [
        ['get', c, undefined],
        ['patch', c, { trainerStaffId: trainer.staffId }],
        ['post', `${c}/cancel`, { reason: 'x' }],
        ['post', `${c}/sessions`, {}],
        ['post', `${c}/sessions/${sessionId}/void`, { reason: 'x' }],
      ] as const;
      for (const [method, url, body] of probes) {
        const req = request(app)[method](url).set('Authorization', manager.auth);
        const res = await (body ? req.send(body) : req);
        expect({ url, status: res.status, code: errorOf(res).code }).toEqual({
          url,
          status: 404,
          code: 'PT_CREDIT_NOT_FOUND',
        });
      }
    });

    it('lets managers void a session, which gives it back', async () => {
      const credit = await sellCredit();
      const sessionId = asCredit(await log(trainer.user, credit.id)).sessions[0]!.id;
      const url = g(`/pt-credits/${credit.id}/sessions/${sessionId}/void`);

      expect(
        (await request(app).post(url).set('Authorization', trainer.user.auth).send({ reason: 'x' }))
          .status,
      ).toBe(403);
      const voided = await request(app)
        .post(url)
        .set('Authorization', owner.auth)
        .send({ reason: 'Logged twice' });
      expect(dataOf(voided)).toMatchObject({
        sessionsUsed: 0,
        sessions: [{ id: sessionId, voided: true, voidReason: 'Logged twice' }],
      });
      expect(
        errorOf(await request(app).post(url).set('Authorization', owner.auth).send({ reason: 'x' }))
          .code,
      ).toBe('SESSION_ALREADY_VOIDED');
    });

    it('hands remaining sessions to a new trainer; cancelled credits cannot be used', async () => {
      const credit = await sellCredit();
      await log(trainer.user, credit.id);
      const next = await addTrainer(app, owner, gymId);
      const changed = await request(app)
        .patch(g(`/pt-credits/${credit.id}`))
        .set('Authorization', owner.auth)
        .send({ trainerStaffId: next.staffId });
      expect(asCredit(changed).trainer.staffId).toBe(next.staffId);
      expect((await log(trainer.user, credit.id)).status).toBe(404);
      const byNext = asCredit(await log(next.user, credit.id));
      expect(byNext.sessions.map((s) => s.trainer.staffId)).toEqual([
        next.staffId,
        trainer.staffId,
      ]);

      const reception = await createUser(app);
      await addStaff(app, owner, gymId, reception, 'RECEPTIONIST');
      const cancelUrl = g(`/pt-credits/${credit.id}/cancel`);
      expect(
        (
          await request(app)
            .post(cancelUrl)
            .set('Authorization', reception.auth)
            .send({ reason: 'x' })
        ).status,
      ).toBe(403);
      const cancelled = await request(app)
        .post(cancelUrl)
        .set('Authorization', owner.auth)
        .send({ reason: 'Injury' });
      expect(dataOf(cancelled)).toMatchObject({ status: 'CANCELLED' });
      expect(errorOf(await log(next.user, credit.id)).code).toBe('PT_CREDIT_CANCELLED');
    });
  });

  describe("a plan's included sessions", () => {
    it('follow the subscription: dates, freezes and cancellation', async () => {
      const planId = await createPlan(app, owner, gymId, {
        ptSessionsIncluded: 4,
        freezeDaysAllowed: 5,
        freezeCountAllowed: 1,
      });
      const sub = dataOf(
        await request(app)
          .post(g(`/members/${memberId}/subscriptions`))
          .set('Authorization', owner.auth)
          .send({ planId }),
      ) as { id: string; endDate: string };
      const activateUrl = g(`/subscriptions/${sub.id}/pt-credit`);

      const activated = await request(app)
        .post(activateUrl)
        .set('Authorization', owner.auth)
        .send({ trainerStaffId: trainer.staffId });
      expect(activated.status).toBe(201);
      expect(dataOf(activated)).toMatchObject({
        source: 'PLAN',
        subscriptionId: sub.id,
        sessionsTotal: 4,
        startDate: today(),
        endDate: sub.endDate,
        totalPaise: 0,
      });
      const creditId = asCredit(activated).id;
      expect(
        errorOf(
          await request(app)
            .post(activateUrl)
            .set('Authorization', owner.auth)
            .send({ trainerStaffId: trainer.staffId }),
        ).code,
      ).toBe('PT_ALREADY_ACTIVATED');

      // Frozen today: no session today; the credit's end date moves with the subscription.
      await request(app)
        .post(g(`/subscriptions/${sub.id}/freezes`))
        .set('Authorization', owner.auth)
        .send({ days: 2 });
      const frozen = await log(trainer.user, creditId);
      expect(frozen.status).toBe(400);
      const credit = await request(app)
        .get(g(`/pt-credits/${creditId}`))
        .set('Authorization', owner.auth);
      expect(dataOf(credit)).toMatchObject({ endDate: addDays(sub.endDate, 2) });

      await request(app)
        .post(g(`/subscriptions/${sub.id}/cancel`))
        .set('Authorization', owner.auth)
        .send({ reason: 'x' });
      const after = await request(app)
        .get(g(`/pt-credits/${creditId}`))
        .set('Authorization', owner.auth);
      expect(dataOf(after)).toMatchObject({ status: 'CANCELLED' });

      const noPt = await createPlan(app, owner, gymId);
      const other = await createMember(app, owner, gymId, mainBranch);
      const plain = dataOf(
        await request(app)
          .post(g(`/members/${other}/subscriptions`))
          .set('Authorization', owner.auth)
          .send({ planId: noPt }),
      ) as { id: string };
      const none = await request(app)
        .post(g(`/subscriptions/${plain.id}/pt-credit`))
        .set('Authorization', owner.auth)
        .send({ trainerStaffId: trainer.staffId });
      expect(errorOf(none).code).toBe('NO_PT_INCLUDED');
    });
  });

  describe('trainers and their clients', () => {
    it('shows a trainer only their own clients, with limited fields', async () => {
      const assigned = await createMember(app, owner, gymId, mainBranch, {
        fullName: 'Assigned Asha',
        email: 'asha@example.com',
        dateOfBirth: '1995-08-21',
        notes: 'Staff only',
      });
      const ptClient = await createMember(app, owner, gymId, mainBranch, { fullName: 'PT Priya' });
      const stranger = await createMember(app, owner, gymId, mainBranch, { fullName: 'Not Mine' });
      const other = await addTrainer(app, owner, gymId);

      const assign = await request(app)
        .put(g(`/members/${assigned}/assigned-trainer`))
        .set('Authorization', owner.auth)
        .send({ trainerStaffId: trainer.staffId });
      expect(dataOf(assign)).toMatchObject({ assignedTrainer: { staffId: trainer.staffId } });
      await sellCredit({}, ptClient);
      await sellCredit({ trainerStaffId: other.staffId }, stranger);

      const list = await request(app).get(g('/my-clients')).set('Authorization', trainer.user.auth);
      expect(list.status).toBe(200);
      const clients = (list.body as { data: Record<string, unknown>[] }).data;
      expect(clients.map((c) => c['fullName'])).toEqual(['Assigned Asha', 'PT Priya']);
      expect(clients[0]).toMatchObject({
        assignedToMe: true,
        openPtCredits: 0,
        age: expect.any(Number) as number,
      });
      expect(clients[1]).toMatchObject({ assignedToMe: false, openPtCredits: 1 });
      const raw = JSON.stringify(list.body);
      for (const hidden of [
        'asha@example.com',
        '1995-08-21',
        'Staff only',
        'emergencyContact',
        'pricePaise',
      ]) {
        expect(raw).not.toContain(hidden);
      }

      // Another trainer's credit for the same client stays out of my view of them.
      await sellCredit({ trainerStaffId: other.staffId }, ptClient);
      const detail = await request(app)
        .get(g(`/my-clients/${ptClient}`))
        .set('Authorization', trainer.user.auth);
      expect((dataOf(detail) as { ptCredits: unknown[] }).ptCredits).toHaveLength(1);
      expect(JSON.stringify(detail.body)).not.toContain('pricePaise');
      const notMine = await request(app)
        .get(g(`/my-clients/${stranger}`))
        .set('Authorization', trainer.user.auth);
      expect(errorOf(notMine).code).toBe('CLIENT_NOT_FOUND');

      // Trainers still cannot use the full member endpoints.
      expect(
        (
          await request(app)
            .get(g(`/members/${assigned}`))
            .set('Authorization', trainer.user.auth)
        ).status,
      ).toBe(403);
      // Non-trainers simply have no clients.
      expect(
        (
          (await request(app).get(g('/my-clients')).set('Authorization', owner.auth)).body as {
            meta: { total: number };
          }
        ).meta.total,
      ).toBe(0);
    });

    it('assigns only real trainers, and unassigns when a trainer leaves', async () => {
      const reception = await createUser(app);
      const receptionStaff = await addStaff(app, owner, gymId, reception, 'RECEPTIONIST');
      const url = g(`/members/${memberId}/assigned-trainer`);
      expect(
        errorOf(
          await request(app)
            .put(url)
            .set('Authorization', owner.auth)
            .send({ trainerStaffId: receptionStaff }),
        ).code,
      ).toBe('NOT_A_TRAINER');

      await request(app)
        .put(url)
        .set('Authorization', owner.auth)
        .send({ trainerStaffId: trainer.staffId });
      await request(app)
        .delete(g(`/staff/${trainer.staffId}`))
        .set('Authorization', owner.auth);
      const member = await request(app)
        .get(g(`/members/${memberId}`))
        .set('Authorization', owner.auth);
      expect(dataOf(member)).toMatchObject({ assignedTrainer: null });

      const next = await addTrainer(app, owner, gymId);
      await request(app)
        .put(url)
        .set('Authorization', owner.auth)
        .send({ trainerStaffId: next.staffId });
      await request(app)
        .delete(g(`/staff/${next.staffId}/trainer-profile`))
        .set('Authorization', owner.auth);
      const again = await request(app)
        .get(g(`/members/${memberId}`))
        .set('Authorization', owner.auth);
      expect(dataOf(again)).toMatchObject({ assignedTrainer: null });
    });

    it('will not archive a member with unused PT sessions', async () => {
      await sellCredit();
      const res = await request(app)
        .patch(g(`/members/${memberId}`))
        .set('Authorization', owner.auth)
        .send({ status: 'ARCHIVED' });
      expect(errorOf(res).code).toBe('MEMBER_HAS_ACTIVE_PT');
    });
  });

  it('shows the member their PT credits in the app, without prices or notes', async () => {
    const person = await createUser(app);
    const linkedMember = await createMember(app, owner, gymId, mainBranch, { email: person.email });
    await request(app)
      .post(g(`/members/${linkedMember}/account-link`))
      .set('Authorization', owner.auth);
    const credit = await sellCredit({}, linkedMember);
    await log(trainer.user, credit.id, { notes: 'Secret trainer note' });

    const mine = await request(app)
      .get('/api/v1/users/me/memberships')
      .set('Authorization', person.auth);
    const memberships = (mine.body as { data: { ptCredits: Record<string, unknown>[] }[] }).data;
    expect(memberships[0]!.ptCredits).toEqual([
      expect.objectContaining({
        id: credit.id,
        name: '10 PT sessions',
        status: 'ACTIVE',
        sessionsLeft: 9,
        sessionDates: [today()],
        trainerName: expect.stringMatching(/\S/) as string,
      }),
    ]);
    const raw = JSON.stringify(mine.body);
    for (const hidden of ['Secret trainer note', 'pricePaise', 'discount']) {
      expect(raw).not.toContain(hidden);
    }
  });
});
