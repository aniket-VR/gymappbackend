import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { disconnectDatabase } from '../../src/config/database.js';
import { financialYear } from '../../src/modules/payments/payments.rules.js';
import { addDays, todayIn } from '../../src/utils/dates.js';
import { splitInclusiveGst } from '../../src/utils/money.js';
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
const fy = () => financialYear(today());

interface PaymentBody {
  id: string;
  receiptNo: string;
  voided: boolean;
  sale: { amountPaidPaise: number; amountDuePaise: number; paymentStatus: string };
}

describe.skipIf(!databaseReachable)('payments (real PostgreSQL)', () => {
  let owner: TestUser;
  let reception: TestUser;
  let gymId: string;
  let mainBranch: string;
  let memberId: string;
  let planId: string;
  let subscriptionId: string; // 100000 paise

  const g = (path: string) => `/api/v1/gyms/${gymId}${path}`;
  const pay = (actor: TestUser, body: Record<string, unknown>) =>
    request(app).post(g('/payments')).set('Authorization', actor.auth).send(body);
  const refund = (actor: TestUser, body: Record<string, unknown>) =>
    request(app).post(g('/payments/refunds')).set('Authorization', actor.auth).send(body);
  const voidIt = (actor: TestUser, id: string) =>
    request(app)
      .post(g(`/payments/${id}/void`))
      .set('Authorization', actor.auth)
      .send({ reason: 'Entered twice' });
  const asPayment = (res: request.Response) => dataOf(res) as unknown as PaymentBody;
  const paid = async (actor: TestUser, body: Record<string, unknown>) => {
    const res = await pay(actor, body);
    expect(res.status).toBe(201);
    return asPayment(res);
  };
  const sell = async (member: string, body: Record<string, unknown>) => {
    const res = await request(app)
      .post(g(`/members/${member}/subscriptions`))
      .set('Authorization', owner.auth)
      .send(body);
    expect(res.status).toBe(201);
    return (dataOf(res) as { id: string }).id;
  };
  const subscription = async (id = subscriptionId) =>
    dataOf(
      await request(app)
        .get(g(`/subscriptions/${id}`))
        .set('Authorization', owner.auth),
    );

  beforeEach(async () => {
    await resetDatabase();
    captureEmails();
    owner = await createUser(app);
    ({ gymId, branchId: mainBranch } = await createGym(app, owner));
    reception = await createUser(app);
    await addStaff(app, owner, gymId, reception, 'RECEPTIONIST');
    memberId = await createMember(app, owner, gymId, mainBranch);
    planId = await createPlan(app, owner, gymId, { gstRateBps: 1800 });
    subscriptionId = await sell(memberId, { planId });
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await disconnectDatabase();
  });

  describe('collecting', () => {
    it('takes installments with sequential receipts, never more than is due', async () => {
      expect(await subscription()).toMatchObject({
        totalPaise: 100000,
        amountPaidPaise: 0,
        amountDuePaise: 100000,
        paymentStatus: 'UNPAID',
      });
      const first = await pay(reception, { subscriptionId, amountPaise: 40000, method: 'CASH' });
      expect(first.status).toBe(201);
      expect(dataOf(first)).toMatchObject({
        kind: 'PAYMENT',
        receiptNo: `RCPT/${fy()}/000001`,
        memberId,
        branchId: mainBranch,
        amountPaise: 40000,
        method: 'CASH',
        paidOn: today(),
        financialYear: fy(),
        recordedBy: { userId: reception.id },
        sale: {
          type: 'SUBSCRIPTION',
          id: subscriptionId,
          amountPaidPaise: 40000,
          amountDuePaise: 60000,
          paymentStatus: 'PARTIALLY_PAID',
        },
      });

      const over = await pay(reception, { subscriptionId, amountPaise: 60001, method: 'CASH' });
      expect(errorOf(over).code).toBe('AMOUNT_EXCEEDS_DUE');
      expect((over.body as { error: { details: unknown[] } }).error.details).toEqual([
        { amountDuePaise: 60000 },
      ]);

      const rest = await paid(reception, {
        subscriptionId,
        amountPaise: 60000,
        method: 'UPI',
        reference: 'UPI-4242',
      });
      expect(rest.receiptNo).toBe(`RCPT/${fy()}/000002`);
      expect(await subscription()).toMatchObject({ amountDuePaise: 0, paymentStatus: 'PAID' });
      expect(
        errorOf(await pay(owner, { subscriptionId, amountPaise: 1, method: 'CASH' })).code,
      ).toBe('AMOUNT_EXCEEDS_DUE');
    });

    it('never overpays under concurrent payments, and receipt numbers stay gapless', async () => {
      const results = await Promise.all(
        [1, 2, 3, 4, 5].map(() =>
          pay(reception, { subscriptionId, amountPaise: 30000, method: 'CASH' }),
        ),
      );
      const ok = results.filter((r) => r.status === 201);
      expect(ok).toHaveLength(3);
      expect(results.filter((r) => r.status === 409).map((r) => errorOf(r).code)).toEqual([
        'AMOUNT_EXCEEDS_DUE',
        'AMOUNT_EXCEEDS_DUE',
      ]);
      expect(ok.map((r) => asPayment(r).receiptNo).sort()).toEqual(
        [1, 2, 3].map((n) => `RCPT/${fy()}/00000${n}`),
      );
      expect(await subscription()).toMatchObject({ amountPaidPaise: 90000, amountDuePaise: 10000 });
    });

    it('validates the sale, the payment date and the amount', async () => {
      const both = await pay(owner, {
        subscriptionId,
        ptCreditId: subscriptionId,
        amountPaise: 1,
        method: 'CASH',
      });
      expect(both.status).toBe(400);
      expect((await pay(owner, { amountPaise: 1, method: 'CASH' })).status).toBe(400);
      expect((await pay(owner, { subscriptionId, amountPaise: 0, method: 'CASH' })).status).toBe(
        400,
      );
      const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();
      const ancient = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString();
      for (const paidAt of [future, ancient]) {
        expect(
          (await pay(owner, { subscriptionId, amountPaise: 1, method: 'CASH', paidAt })).status,
        ).toBe(400);
      }
      const late = await paid(owner, {
        subscriptionId,
        amountPaise: 1,
        method: 'CASH',
        paidAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString(),
      });
      expect(late).toMatchObject({ paidOn: addDays(today(), -3) });

      const otherOwner = await createUser(app);
      const other = await createGym(app, otherOwner, 'Other Gym');
      const theirMember = await createMember(app, otherOwner, other.gymId, other.branchId);
      const theirPlan = await createPlan(app, otherOwner, other.gymId);
      const theirSub = (
        dataOf(
          await request(app)
            .post(`/api/v1/gyms/${other.gymId}/members/${theirMember}/subscriptions`)
            .set('Authorization', otherOwner.auth)
            .send({ planId: theirPlan }),
        ) as { id: string }
      ).id;
      const foreign = await pay(owner, {
        subscriptionId: theirSub,
        amountPaise: 1,
        method: 'CASH',
      });
      expect(errorOf(foreign).code).toBe('SUBSCRIPTION_NOT_FOUND');
    });

    it('collects for PT packages too; PT included in a plan is never due', async () => {
      const trainer = await addTrainer(app, owner, gymId);
      const pkg = await request(app)
        .post(g('/pt-packages'))
        .set('Authorization', owner.auth)
        .send({ name: '10 PT', sessionCount: 10, validityDays: 30, pricePaise: 500000 });
      const credit = await request(app)
        .post(g(`/members/${memberId}/pt-credits`))
        .set('Authorization', owner.auth)
        .send({ packageId: (dataOf(pkg) as { id: string }).id, trainerStaffId: trainer.staffId });
      const creditId = (dataOf(credit) as { id: string }).id;
      expect(dataOf(credit)).toMatchObject({ amountDuePaise: 500000, paymentStatus: 'UNPAID' });

      const p = await paid(reception, {
        ptCreditId: creditId,
        amountPaise: 200000,
        method: 'CARD',
      });
      expect(p.sale).toMatchObject({ amountDuePaise: 300000, paymentStatus: 'PARTIALLY_PAID' });

      const ptPlan = await createPlan(app, owner, gymId, { ptSessionsIncluded: 4 });
      const other = await createMember(app, owner, gymId, mainBranch);
      const sub = await sell(other, { planId: ptPlan });
      const planCredit = await request(app)
        .post(g(`/subscriptions/${sub}/pt-credit`))
        .set('Authorization', owner.auth)
        .send({ trainerStaffId: trainer.staffId });
      expect(dataOf(planCredit)).toMatchObject({ totalPaise: 0, paymentStatus: 'PAID' });
      const none = await pay(owner, {
        ptCreditId: (dataOf(planCredit) as { id: string }).id,
        amountPaise: 1,
        method: 'CASH',
      });
      expect(errorOf(none).code).toBe('AMOUNT_EXCEEDS_DUE');
    });
  });

  describe('receipts', () => {
    it('prints the GST breakdown, the branch and the gym as it was when issued', async () => {
      const before = await paid(reception, { subscriptionId, amountPaise: 59000, method: 'CASH' });

      const settings = await request(app).patch(g('')).set('Authorization', owner.auth).send({
        legalName: 'Iron Temple Fitness LLP',
        gstin: '27aapfu0939f1zv',
        receiptPrefix: 'it',
      });
      expect(dataOf(settings)).toMatchObject({ gstin: '27AAPFU0939F1ZV', receiptPrefix: 'IT' });
      const after = await paid(reception, { subscriptionId, amountPaise: 1000, method: 'CASH' });
      expect(after.receiptNo).toBe(`IT/${fy()}/000002`);

      const receipt = await request(app)
        .get(g(`/payments/${after.id}/receipt`))
        .set('Authorization', reception.auth);
      expect(dataOf(receipt)).toMatchObject({
        title: 'Payment receipt',
        receiptNo: `IT/${fy()}/000002`,
        issuedOn: today(),
        issuer: {
          name: 'Iron Temple Fitness LLP',
          gstin: '27AAPFU0939F1ZV',
          branch: { name: 'Main Branch' },
        },
        item: { type: 'SUBSCRIPTION', totalPaise: 100000 },
        amountPaise: 1000,
        gstRateBps: 1800,
        taxBreakdown: splitInclusiveGst(1000, 1800),
        balance: { amountPaidPaise: 60000, amountDuePaise: 40000 },
        voided: false,
      });
      // The earlier receipt keeps the details it was issued with.
      const old = await request(app)
        .get(g(`/payments/${before.id}/receipt`))
        .set('Authorization', owner.auth);
      expect(dataOf(old)).toMatchObject({
        receiptNo: `RCPT/${fy()}/000001`,
        issuer: { name: 'Iron Temple', gstin: null },
      });
    });

    it('only lets the owner change billing details, and checks the GSTIN', async () => {
      const bad = await request(app)
        .patch(g(''))
        .set('Authorization', owner.auth)
        .send({ gstin: '27AAPFU0939F1ZA' });
      expect(bad.status).toBe(400);
      const manager = await createUser(app);
      await addStaff(app, owner, gymId, manager, 'MANAGER');
      const denied = await request(app)
        .patch(g(''))
        .set('Authorization', manager.auth)
        .send({ receiptPrefix: 'X' });
      expect(denied.status).toBe(403);
    });
  });

  describe('refunds and voids', () => {
    it('refunds up to what was paid, also after cancelling; front desk cannot', async () => {
      await paid(reception, { subscriptionId, amountPaise: 30000, method: 'CASH' });
      const body = { subscriptionId, amountPaise: 30000, method: 'CASH', reason: 'Moving city' };
      expect((await refund(reception, body)).status).toBe(403);
      expect((await refund(owner, { ...body, reason: undefined })).status).toBe(400);
      expect(errorOf(await refund(owner, { ...body, amountPaise: 30001 })).code).toBe(
        'REFUND_EXCEEDS_PAID',
      );

      await request(app)
        .post(g(`/subscriptions/${subscriptionId}/cancel`))
        .set('Authorization', owner.auth)
        .send({ reason: 'Moving city' });
      expect(
        errorOf(await pay(owner, { subscriptionId, amountPaise: 1, method: 'CASH' })).code,
      ).toBe('SALE_CANCELLED');
      const res = await refund(owner, body);
      expect(res.status).toBe(201);
      expect(dataOf(res)).toMatchObject({
        kind: 'REFUND',
        receiptNo: `RCPT/RF/${fy()}/000001`,
        note: 'Moving city',
        sale: { amountPaidPaise: 0, amountDuePaise: 0, paymentStatus: 'CANCELLED' },
      });
      const voucher = await request(app)
        .get(g(`/payments/${asPayment(res).id}/receipt`))
        .set('Authorization', owner.auth);
      expect(dataOf(voucher)).toMatchObject({ title: 'Refund voucher', kind: 'REFUND' });
    });

    it('voids mistakes, keeping receipt numbers, in an order that keeps balances valid', async () => {
      const p1 = await paid(reception, { subscriptionId, amountPaise: 50000, method: 'CASH' });
      expect((await voidIt(reception, p1.id)).status).toBe(403);
      const voided = await voidIt(owner, p1.id);
      expect(dataOf(voided)).toMatchObject({
        voided: true,
        voidReason: 'Entered twice',
        receiptNo: `RCPT/${fy()}/000001`,
        sale: { amountPaidPaise: 0, paymentStatus: 'UNPAID' },
      });
      expect(errorOf(await voidIt(owner, p1.id)).code).toBe('PAYMENT_ALREADY_VOIDED');
      const receipt = await request(app)
        .get(g(`/payments/${p1.id}/receipt`))
        .set('Authorization', owner.auth);
      expect(dataOf(receipt)).toMatchObject({ voided: true });

      // Numbers are never reused.
      const p2 = await paid(reception, { subscriptionId, amountPaise: 50000, method: 'CASH' });
      expect(p2.receiptNo).toBe(`RCPT/${fy()}/000002`);
      const r = asPayment(
        await refund(owner, { subscriptionId, amountPaise: 20000, method: 'CASH', reason: 'x' }),
      );
      // Voiding p2 would leave -20000 paid: void the refund first.
      expect(errorOf(await voidIt(owner, p2.id)).code).toBe('VOID_WOULD_UNBALANCE');
      expect((await voidIt(owner, r.id)).status).toBe(200);
      expect((await voidIt(owner, p2.id)).status).toBe(200);
      expect(await subscription()).toMatchObject({ amountPaidPaise: 0 });
    });
  });

  describe('lists, dues and access', () => {
    it('lists payments with day-end totals and filters', async () => {
      await paid(reception, { subscriptionId, amountPaise: 70000, method: 'CASH' });
      const upi = await paid(reception, { subscriptionId, amountPaise: 10000, method: 'UPI' });
      await refund(owner, { subscriptionId, amountPaise: 5000, method: 'CASH', reason: 'x' });
      await voidIt(owner, upi.id);

      const all = await request(app)
        .get(g(`/payments?from=${today()}&to=${today()}`))
        .set('Authorization', reception.auth);
      expect(all.body).toMatchObject({
        meta: {
          total: 2,
          summary: { collectedPaise: 70000, refundedPaise: 5000, netPaise: 65000 },
        },
      });
      const voided = await request(app)
        .get(g('/payments?status=VOIDED'))
        .set('Authorization', reception.auth);
      expect(voided.body).toMatchObject({ meta: { total: 1 }, data: [{ id: upi.id }] });
      const refunds = await request(app)
        .get(g('/payments?kind=REFUND'))
        .set('Authorization', reception.auth);
      expect(refunds.body).toMatchObject({ meta: { total: 1 }, data: [{ kind: 'REFUND' }] });
    });

    it('lists what is still due, across subscriptions and PT packages', async () => {
      await paid(reception, { subscriptionId, amountPaise: 40000, method: 'CASH' });
      const paidUp = await createMember(app, owner, gymId, mainBranch);
      const paidSub = await sell(paidUp, { planId });
      await paid(reception, { subscriptionId: paidSub, amountPaise: 100000, method: 'CASH' });
      const cancelled = await createMember(app, owner, gymId, mainBranch);
      const cancelledSub = await sell(cancelled, { planId });
      await request(app)
        .post(g(`/subscriptions/${cancelledSub}/cancel`))
        .set('Authorization', owner.auth)
        .send({ reason: 'x' });

      const dues = await request(app).get(g('/dues')).set('Authorization', reception.auth);
      expect(dues.status).toBe(200);
      expect(dues.body).toMatchObject({
        meta: { total: 1, totalDuePaise: 60000 },
        data: [
          {
            sale: { type: 'SUBSCRIPTION', id: subscriptionId, amountDuePaise: 60000 },
            member: { id: memberId },
            branchId: mainBranch,
          },
        ],
      });
    });

    it("keeps branch-restricted staff to their branches' payments and dues", async () => {
      const p = await paid(owner, { subscriptionId, amountPaise: 1000, method: 'CASH' });
      const baner = await addBranch(app, owner, gymId, 'Baner');
      const banerDesk = await createUser(app);
      await addStaff(app, owner, gymId, banerDesk, 'RECEPTIONIST', [baner]);

      expect(
        errorOf(await pay(banerDesk, { subscriptionId, amountPaise: 1, method: 'CASH' })).code,
      ).toBe('SUBSCRIPTION_NOT_FOUND');
      for (const url of [g(`/payments/${p.id}`), g(`/payments/${p.id}/receipt`)]) {
        expect(errorOf(await request(app).get(url).set('Authorization', banerDesk.auth)).code).toBe(
          'PAYMENT_NOT_FOUND',
        );
      }
      const list = await request(app).get(g('/payments')).set('Authorization', banerDesk.auth);
      expect(list.body).toMatchObject({ meta: { total: 0, summary: { netPaise: 0 } } });
      const dues = await request(app).get(g('/dues')).set('Authorization', banerDesk.auth);
      expect(dues.body).toMatchObject({ meta: { total: 0, totalDuePaise: 0 } });
      const otherBranch = await request(app)
        .get(g(`/dues?branchId=${mainBranch}`))
        .set('Authorization', banerDesk.auth);
      expect(errorOf(otherBranch).code).toBe('BRANCH_RESTRICTED');

      // A Baner member pays at Baner by default.
      const banerMember = await createMember(app, owner, gymId, baner);
      const banerSub = await sell(banerMember, { planId, branchId: baner });
      const atBaner = await paid(banerDesk, {
        subscriptionId: banerSub,
        amountPaise: 1,
        method: 'CASH',
      });
      expect(atBaner).toMatchObject({ branchId: baner });
    });

    it('gives trainers no access to payments', async () => {
      const trainer = await addTrainer(app, owner, gymId);
      expect(
        (await request(app).get(g('/payments')).set('Authorization', trainer.user.auth)).status,
      ).toBe(403);
      expect(
        (await request(app).get(g('/dues')).set('Authorization', trainer.user.auth)).status,
      ).toBe(403);
      expect(
        (await pay(trainer.user, { subscriptionId, amountPaise: 1, method: 'CASH' })).status,
      ).toBe(403);
    });
  });

  describe('member app', () => {
    it('shows members their own receipts and dues, without staff notes', async () => {
      const person = await createUser(app);
      const linked = await createMember(app, owner, gymId, mainBranch, { email: person.email });
      await request(app)
        .post(g(`/members/${linked}/account-link`))
        .set('Authorization', owner.auth);
      const sub = await sell(linked, { planId });
      const p = await paid(reception, {
        subscriptionId: sub,
        amountPaise: 25000,
        method: 'UPI',
        note: 'Staff-only remark',
      });
      const mistake = await paid(reception, {
        subscriptionId: sub,
        amountPaise: 1,
        method: 'CASH',
      });
      await voidIt(owner, mistake.id);
      await paid(reception, { subscriptionId, amountPaise: 5, method: 'CASH' }); // someone else

      const mine = await request(app)
        .get('/api/v1/users/me/payments')
        .set('Authorization', person.auth);
      expect(mine.body).toMatchObject({
        meta: { total: 1 },
        data: [{ id: p.id, gymName: 'Iron Temple', kind: 'PAYMENT', amountPaise: 25000 }],
      });
      expect(JSON.stringify(mine.body)).not.toContain('Staff-only remark');

      const receipt = await request(app)
        .get(`/api/v1/users/me/payments/${p.id}/receipt`)
        .set('Authorization', person.auth);
      expect(dataOf(receipt)).toMatchObject({
        receiptNo: p.receiptNo,
        balance: { amountPaidPaise: 25000, amountDuePaise: 75000 },
      });
      expect(JSON.stringify(receipt.body)).not.toContain('Staff-only remark');
      for (const id of [mistake.id]) {
        const res = await request(app)
          .get(`/api/v1/users/me/payments/${id}/receipt`)
          .set('Authorization', person.auth);
        expect(errorOf(res).code).toBe('RECEIPT_NOT_FOUND');
      }
      const stranger = await createUser(app);
      const theirs = await request(app)
        .get(`/api/v1/users/me/payments/${p.id}/receipt`)
        .set('Authorization', stranger.auth);
      expect(errorOf(theirs).code).toBe('RECEIPT_NOT_FOUND');

      const memberships = await request(app)
        .get('/api/v1/users/me/memberships')
        .set('Authorization', person.auth);
      expect(memberships.body).toMatchObject({
        data: [{ subscriptions: [{ amountDuePaise: 75000, paymentStatus: 'PARTIALLY_PAID' }] }],
      });
    });
  });
});
