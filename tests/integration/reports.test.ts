import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { disconnectDatabase } from '../../src/config/database.js';
import { withReportTenant, withTenant } from '../../src/config/tenancy.js';
import { monthOf, monthStart } from '../../src/modules/expenses/expenses.rules.js';
import { isoWeekday } from '../../src/modules/reports/reports.rules.js';
import { getProfitAndLoss } from '../../src/modules/reports/reports.service.js';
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

type Json = Record<string, unknown>;
interface Body<T = Json> {
  data: T;
  meta: Json & { totals?: Json };
}

/**
 * One gym with two branches and a known history (all money recorded today; memberships with
 * past start dates), read by every report. Nothing below changes the data, so the dataset is
 * built once.
 */
describe.skipIf(!databaseReachable)('reports (real PostgreSQL)', () => {
  const today = todayIn('Asia/Kolkata');
  const d = (days: number) => addDays(today, days);
  const monthFrom = monthStart(monthOf(today));

  let owner: TestUser;
  let manager: TestUser;
  let northManager: TestUser;
  let reception: TestUser;
  let trainerUser: TestUser;
  let outsider: TestUser;
  let gymId: string;
  let main: string;
  let north: string;
  let otherBranch: string;
  const members: Record<string, string> = {};
  const subs: Record<string, string> = {};
  const evilName = '=HYPERLINK("http://evil.example","Click")';

  const g = (path: string) => `/api/v1/gyms/${gymId}${path}`;
  const post = async (actor: TestUser, path: string, body: Json = {}, status = 201) => {
    const res = await request(app).post(g(path)).set('Authorization', actor.auth).send(body);
    expect(res.status, JSON.stringify(res.body)).toBe(status);
    return dataOf(res);
  };
  const report = (actor: TestUser, name: string, query = '') =>
    request(app)
      .get(g(`/reports/${name}${query}`))
      .set('Authorization', actor.auth);
  const ok = async <T = Json>(actor: TestUser, name: string, query = '') => {
    const res = await report(actor, name, query);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body as Body<T>;
  };

  beforeAll(async () => {
    await resetDatabase();
    captureEmails();
    owner = await createUser(app);
    ({ gymId, branchId: main } = await createGym(app, owner));
    north = await addBranch(app, owner, gymId, 'North');
    manager = await createUser(app);
    const managerStaffId = await addStaff(app, owner, gymId, manager, 'MANAGER');
    northManager = await createUser(app);
    await addStaff(app, owner, gymId, northManager, 'MANAGER', [north]);
    reception = await createUser(app);
    const receptionStaffId = await addStaff(app, owner, gymId, reception, 'RECEPTIONIST');
    const trainer = await addTrainer(app, owner, gymId);
    trainerUser = trainer.user;
    outsider = await createUser(app);
    ({ branchId: otherBranch } = await createGym(app, outsider, 'Other Gym'));

    const p30 = await createPlan(app, owner, gymId, {
      durationValue: 30,
      durationUnit: 'DAY',
      pricePaise: 100000,
      gstRateBps: 1800,
    });
    const p90 = await createPlan(app, owner, gymId, {
      durationValue: 90,
      durationUnit: 'DAY',
      pricePaise: 250000,
      freezeDaysAllowed: 30,
      freezeCountAllowed: 1,
    });
    const member = async (key: string, branch: string, fullName = `Member ${key}`) => {
      members[key] = await createMember(app, owner, gymId, branch, {
        fullName,
        joinedOn: d(-200),
      });
    };
    const sell = async (key: string, planId: string, startDate: string) => {
      const sold = (await post(owner, `/members/${members[key]}/subscriptions`, {
        planId,
        startDate,
      })) as { id: string };
      subs[key] = sold.id;
      return sold;
    };

    for (const key of ['A', 'B', 'C', 'E', 'F', 'H', 'I']) await member(key, main);
    await member('D', north);
    await member('G', main, evilName);
    // A: churned. B: renewed once, then churned. C: running. D (North): running.
    // E: churned long ago, back now (returning), ends within 7 days. F: ended, may still renew.
    // G, H: running, absent. I: running, frozen today.
    await sell('A', p30, d(-100));
    await sell('B', p30, d(-100));
    await sell('B', p30, d(-70));
    const c = await sell('C', p30, d(-10));
    const dSub = await sell('D', p90, d(-5));
    await sell('E', p30, d(-200));
    const e2 = await sell('E', p30, d(-25));
    const aSub = { id: '' };
    await sell('F', p30, d(-35));
    await sell('G', p90, d(-60));
    await sell('H', p90, d(-60));
    const i = await sell('I', p90, d(-60));
    await post(owner, `/subscriptions/${i.id}/freezes`, { days: 7 });

    // Money, all today.
    await post(reception, '/payments', {
      subscriptionId: c.id,
      amountPaise: 100000,
      method: 'UPI',
    });
    await post(owner, '/payments', {
      subscriptionId: dSub.id,
      amountPaise: 100000,
      method: 'CASH',
    });
    await post(reception, '/payments', {
      subscriptionId: e2.id,
      amountPaise: 50000,
      method: 'CASH',
    });
    await post(owner, '/payments/refunds', {
      subscriptionId: e2.id,
      amountPaise: 20000,
      method: 'CASH',
      reason: 'Partial refund',
    });
    const aSubs = await request(app)
      .get(g(`/members/${members['A']}/subscriptions`))
      .set('Authorization', owner.auth);
    aSub.id = (aSubs.body as { data: { id: string }[] }).data[0]?.id ?? '';
    const mistake = (await post(owner, '/payments', {
      subscriptionId: aSub.id,
      amountPaise: 100000,
      method: 'CASH',
    })) as { id: string };
    await post(owner, `/payments/${mistake.id}/void`, { reason: 'Entered twice' }, 200);

    // Personal training: a package for C, commission 300 per session, two sessions.
    await request(app)
      .put(g(`/staff/${trainer.staffId}/pay`))
      .set('Authorization', owner.auth)
      .send({ monthlySalaryPaise: null, ptSessionRatePaise: 30000 })
      .expect(200);
    const pkg = (await post(owner, '/pt-packages', {
      name: '10 PT',
      sessionCount: 10,
      validityDays: 30,
      pricePaise: 200000,
      gstRateBps: 1800,
    })) as { id: string };
    const credit = (await post(owner, `/members/${members['C']}/pt-credits`, {
      packageId: pkg.id,
      trainerStaffId: trainer.staffId,
      startDate: d(-1),
    })) as { id: string };
    await post(owner, '/payments', { ptCreditId: credit.id, amountPaise: 200000, method: 'UPI' });
    await post(trainerUser, `/pt-credits/${credit.id}/sessions`);
    await post(trainerUser, `/pt-credits/${credit.id}/sessions`, { sessionDate: d(-1) });
    await request(app)
      .put(g(`/members/${members['H']}/assigned-trainer`))
      .set('Authorization', owner.auth)
      .send({ trainerStaffId: trainer.staffId })
      .expect(200);

    // Expenses, all today.
    const categories = (
      await request(app).get(g('/expense-categories')).set('Authorization', owner.auth)
    ).body as { data: { id: string; name: string; systemKey: string | null }[] };
    const rent = categories.data.find((cat) => cat.name === 'Rent');
    const other = categories.data.find((cat) => !cat.systemKey && cat.name !== 'Rent');
    const spend = { method: 'CASH', description: 'Monthly' };
    await post(owner, '/expenses', {
      ...spend,
      branchId: main,
      categoryId: rent?.id,
      amountPaise: 500000,
    });
    await post(owner, '/expenses', {
      ...spend,
      branchId: north,
      categoryId: other?.id,
      amountPaise: 11800,
      gstPaise: 1800,
    });
    const payout = { branchId: main, month: monthOf(today), method: 'BANK_TRANSFER' };
    await post(owner, '/payroll/salary-payouts', {
      ...payout,
      staffId: managerStaffId,
      amountPaise: 3000000,
    });
    await post(owner, '/payroll/salary-payouts', {
      ...payout,
      staffId: receptionStaffId,
      amountPaise: 1500000,
    });
    await post(owner, '/payroll/commission-payouts', {
      ...payout,
      staffId: trainer.staffId,
      amountPaise: 60000,
    });

    // Visits: three at the desk today, plus history (C by QR at 18:00 IST three days ago, H 20
    // days ago, and a voided visit by G that must not count).
    for (const [key, branchId] of [
      ['C', main],
      ['D', north],
      ['E', main],
    ] as const) {
      await post(reception, '/check-ins', { memberId: members[key], branchId });
    }
    await withTenant({ gymId, userId: owner.id }, async (db) => {
      const visit = (key: string, date: string, at: string, extra = {}) =>
        db.checkIn.create({
          data: {
            gymId,
            memberId: members[key] ?? '',
            subscriptionId: subs[key] ?? null,
            branchId: main,
            visitDate: new Date(`${date}T00:00:00.000Z`),
            checkedInAt: new Date(`${date}T${at}Z`),
            method: 'QR',
            ...extra,
          },
        });
      await visit('C', d(-3), '12:30:00.000');
      await visit('H', d(-20), '03:00:00.000', { method: 'DESK' });
      await visit('G', d(-2), '04:00:00.000', { voidedAt: new Date(), voidReason: 'Wrong member' });
    });
  }, 120_000);

  afterAll(async () => {
    await disconnectDatabase();
  });

  describe('memberships', () => {
    it('counts new members, sales by type, expiries and their outcome', async () => {
      const { data, meta } = await ok<{
        periods: Json[];
        totals: Json;
        graceDays: number;
      }>(owner, 'memberships', `?from=${d(-200)}&groupBy=month`);
      expect(meta).toMatchObject({ from: d(-200), to: today, groupBy: 'month', today });
      expect(meta['branchIds']).toBeNull();
      expect(data.graceDays).toBe(30);
      expect(data.totals).toEqual({
        newMembers: 9,
        newSales: 9,
        renewals: 1,
        returning: 1,
        salesRevenuePaise: 7 * 100000 + 4 * 250000,
        expired: 5,
        renewed: 1,
        churned: 3,
        pending: 1,
        renewalRate: 0.25,
        churnRate: 0.75,
      });
      // Running today: C, D, E, G, H and I (frozen members are still members).
      expect(data.periods.at(-1)?.['activeMembers']).toBe(6);
      expect(data.periods.map((p) => p['period'])).toContain(monthOf(today));
    });

    it('tracks active members day by day', async () => {
      const { data } = await ok<{ periods: Json[] }>(
        owner,
        'memberships',
        `?from=${d(-72)}&to=${d(-70)}&groupBy=day`,
      );
      // A and B's first plan end on day -71; B's renewal starts on day -70.
      expect(data.periods.map((p) => [p['period'], p['activeMembers'], p['expired']])).toEqual([
        [d(-72), 2, 0],
        [d(-71), 2, 2],
        [d(-70), 1, 0],
      ]);
    });

    it('a shorter grace period turns a late renewal into a return', async () => {
      const { data } = await ok<{ totals: Json }>(
        owner,
        'memberships',
        `?from=${d(-200)}&graceDays=0`,
      );
      // B renewed the next day: still a renewal. F could only renew the day after ending: churned.
      expect(data.totals).toMatchObject({ renewals: 1, returning: 1, pending: 0, churned: 4 });
    });

    it('branch-restricted managers see their branches only', async () => {
      const { data, meta } = await ok<{ totals: Json; periods: Json[] }>(
        northManager,
        'memberships',
        `?from=${d(-200)}&groupBy=month`,
      );
      expect(meta['branchIds']).toEqual([north]);
      expect(data.totals).toMatchObject({
        newMembers: 1,
        newSales: 1,
        renewals: 0,
        salesRevenuePaise: 250000,
        expired: 0,
      });
      expect(data.periods.at(-1)?.['activeMembers']).toBe(1);
    });

    it('downloads as CSV', async () => {
      const res = await report(owner, 'memberships', `?from=${d(-200)}&groupBy=month&format=csv`);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
      expect(res.headers['content-disposition']).toBe(
        `attachment; filename=memberships-${d(-200)}-to-${today}.csv`,
      );
      expect(res.headers['cache-control']).toBe('no-store');
      const lines = res.text
        .replace(/^\uFEFF/, '')
        .trimEnd()
        .split('\r\n');
      expect(lines[0]).toContain('"new_members","new_sales","renewals"');
      expect(lines.at(-1)).toMatch(new RegExp(`^"${monthOf(today)}",`));
    });
  });

  describe('money', () => {
    it('sums collections per method, branch and sale, without voided payments', async () => {
      const { data } = await ok<{
        totals: Json;
        byMethod: Json[];
        byBranch: Json[];
        bySale: Json;
        periods: Json[];
      }>(owner, 'collections', `?from=${today}&to=${today}`);
      expect(data.totals).toEqual({
        collectedPaise: 450000,
        refundedPaise: 20000,
        netPaise: 430000,
        payments: 4,
        refunds: 1,
      });
      expect(data.byMethod.find((m) => m['method'] === 'UPI')).toMatchObject({ netPaise: 300000 });
      expect(data.byMethod.find((m) => m['method'] === 'CASH')).toMatchObject({
        collectedPaise: 150000,
        refundedPaise: 20000,
      });
      expect(data.byMethod).toHaveLength(6);
      expect(data.byBranch).toEqual([
        {
          branchId: main,
          name: 'Main Branch',
          collectedPaise: 350000,
          refundedPaise: 20000,
          netPaise: 330000,
        },
        {
          branchId: north,
          name: 'North',
          collectedPaise: 100000,
          refundedPaise: 0,
          netPaise: 100000,
        },
      ]);
      expect(data.bySale).toEqual({
        membership: { collectedPaise: 250000, refundedPaise: 20000, netPaise: 230000 },
        pt: { collectedPaise: 200000, refundedPaise: 0, netPaise: 200000 },
      });
      expect(data.periods).toEqual([
        {
          period: today,
          collectedPaise: 450000,
          refundedPaise: 20000,
          netPaise: 430000,
          payments: 4,
          refunds: 1,
        },
      ]);

      // Agrees with the payments list's own totals.
      const list = await request(app)
        .get(g(`/payments?from=${today}&to=${today}`))
        .set('Authorization', owner.auth);
      expect((list.body as { meta: { summary: Json } }).meta.summary).toEqual({
        collectedPaise: 450000,
        refundedPaise: 20000,
        netPaise: 430000,
      });
    });

    it('splits GST exactly as the receipts do', async () => {
      const { data } = await ok<{
        rates: {
          gstRateBps: number;
          netTaxablePaise: number;
          netGstPaise: number;
          payments: Json;
          refunds: Json;
        }[];
        totals: Json;
        lines: Json[];
        months: Json[];
      }>(owner, 'gst', `?from=${today}&to=${today}`);

      const list = await request(app)
        .get(g(`/payments?from=${today}&to=${today}&pageSize=100`))
        .set('Authorization', owner.auth);
      const expected = new Map<number, { taxable: number; gst: number }>();
      for (const p of (list.body as { data: { id: string; kind: string }[] }).data) {
        const receipt = dataOf(
          await request(app)
            .get(g(`/payments/${p.id}/receipt`))
            .set('Authorization', owner.auth),
        ) as { gstRateBps: number; taxBreakdown: { basePaise: number; gstPaise: number } };
        const sign = p.kind === 'REFUND' ? -1 : 1;
        const entry = expected.get(receipt.gstRateBps) ?? { taxable: 0, gst: 0 };
        entry.taxable += sign * receipt.taxBreakdown.basePaise;
        entry.gst += sign * receipt.taxBreakdown.gstPaise;
        expected.set(receipt.gstRateBps, entry);
      }
      expect(data.rates.map((r) => [r.gstRateBps, r.netTaxablePaise, r.netGstPaise])).toEqual(
        [...expected.entries()]
          .sort(([a], [b]) => a - b)
          .map(([rate, v]) => [rate, v.taxable, v.gst]),
      );
      expect(data.rates.find((r) => r.gstRateBps === 1800)?.payments).toMatchObject({
        count: 3,
        grossPaise: 350000,
      });
      expect(data.rates.find((r) => r.gstRateBps === 1800)?.refunds).toMatchObject({
        count: 1,
        grossPaise: 20000,
      });
      const outputGst = [...expected.values()].reduce((sum, v) => sum + v.gst, 0);
      expect(data.totals).toEqual({
        outputTaxablePaise: [...expected.values()].reduce((sum, v) => sum + v.taxable, 0),
        outputGstPaise: outputGst,
        inputGstPaise: 1800,
        netGstPaise: outputGst - 1800,
      });
      expect(data.lines).toHaveLength(2);
      expect(data.months).toHaveLength(1);

      const csv = await report(owner, 'gst', `?from=${today}&to=${today}&format=csv`);
      expect(csv.text).toContain(
        '"month","gst_rate_percent","gross_inr","taxable_value_inr","gst_inr"',
      );
      expect(csv.text).toContain(`"${monthOf(today)}",18,3300.00,`);
    });

    it('profit and loss: owners see every payout, managers only those below them', async () => {
      const full = await ok<{ totals: Json; payoutsIncluded: string; expensesByCategory: Json[] }>(
        owner,
        'profit-and-loss',
        `?from=${today}&to=${today}`,
      );
      expect(full.data.payoutsIncluded).toBe('ALL');
      expect(full.data.totals).toMatchObject({
        incomePaise: 430000,
        membershipIncomePaise: 230000,
        ptIncomePaise: 200000,
        expensesPaise: 500000 + 11800 + 3000000 + 1500000 + 60000,
        generalExpensesPaise: 511800,
        salaryPaise: 4500000,
        commissionPaise: 60000,
        profitPaise: 430000 - 5071800,
      });
      expect(full.data.expensesByCategory[0]).toMatchObject({
        kind: 'SALARY',
        amountPaise: 4500000,
      });

      const partial = await ok<{ totals: Json; payoutsIncluded: string }>(
        manager,
        'profit-and-loss',
        `?from=${today}&to=${today}`,
      );
      expect(partial.data.payoutsIncluded).toBe('BELOW_YOUR_ROLE');
      // The manager's own salary (3,000,000) is not theirs to see.
      expect(partial.data.totals).toMatchObject({ salaryPaise: 1500000, expensesPaise: 2071800 });

      const northOnly = await ok<{ totals: Json }>(
        northManager,
        'profit-and-loss',
        `?from=${today}&to=${today}`,
      );
      expect(northOnly.data.totals).toMatchObject({
        incomePaise: 100000,
        expensesPaise: 11800,
        profitPaise: 88200,
      });
    });

    it('plan mix ranks plans and PT packages by revenue', async () => {
      const { data } = await ok<{ plans: Json[]; ptPackages: Json[]; totals: Json }>(
        owner,
        'plans',
        `?from=${today}&to=${today}`,
      );
      expect(data.plans.map((p) => [p['sales'], p['revenuePaise'], p['revenueShare']])).toEqual([
        [4, 1000000, 0.5882],
        [7, 700000, 0.4118],
      ]);
      expect(data.plans[1]).toMatchObject({ newSales: 5, renewals: 1, returning: 1 });
      expect(data.ptPackages).toEqual([
        expect.objectContaining({ name: '10 PT', sales: 1, sessions: 10, revenuePaise: 200000 }),
      ]);
      expect(data.totals).toEqual({
        membershipSales: 11,
        membershipRevenuePaise: 1700000,
        ptPackageSales: 1,
        ptPackageRevenuePaise: 200000,
      });
      const csv = await report(owner, 'plans', `?from=${today}&to=${today}&format=csv`);
      expect(csv.text).toContain('"PT_PACKAGE","10 PT","ACTIVE",1,2000.00,0.00');
    });
  });

  describe('attendance and trainers', () => {
    it('counts visits, peak times and branches, without voided check-ins', async () => {
      const { data } = await ok<{
        periods: Json[];
        totals: Json;
        heatmap: Json[];
        byBranch: Json[];
        byWeekday: Json[];
        byHour: Json[];
      }>(owner, 'attendance', `?from=${d(-6)}&to=${today}`);
      expect(data.periods).toHaveLength(7);
      expect(data.periods.find((p) => p['period'] === d(-3))).toEqual({
        period: d(-3),
        visits: 1,
        members: 1,
      });
      expect(data.periods.find((p) => p['period'] === d(-2))?.['visits']).toBe(0);
      expect(data.totals).toMatchObject({
        visits: 4,
        uniqueMembers: 3,
        visitsPerMember: 1.33,
        qr: 1,
        desk: 3,
        overrides: 0,
      });
      expect(data.heatmap).toContainEqual({ weekday: isoWeekday(d(-3)), hour: 18, visits: 1 });
      expect(data.byHour).toHaveLength(24);
      expect(data.byWeekday).toHaveLength(7);
      expect(data.byBranch).toEqual([
        { branchId: main, name: 'Main Branch', visits: 3, members: 2 },
        { branchId: north, name: 'North', visits: 1, members: 1 },
      ]);
    });

    it('lists members who stopped coming, longest absent first, CSV formula-safe', async () => {
      const { data, meta } = await ok<Json[]>(owner, 'inactive-members', '?days=14');
      // G never came (the voided visit does not count), H 20 days ago. I is frozen; others came.
      expect(data.map((m) => [m['memberId'], m['lastVisitOn'], m['daysAbsent']])).toEqual([
        [members['G'], null, null],
        [members['H'], d(-20), 20],
      ]);
      expect(meta).toMatchObject({ total: 2, days: 14, today });
      expect((await ok<Json[]>(owner, 'inactive-members', '?days=21')).data).toHaveLength(1);
      expect((await ok<Json[]>(northManager, 'inactive-members')).data).toEqual([]);

      const csv = await report(owner, 'inactive-members', '?format=csv');
      expect(csv.headers['x-total-count']).toBe('2');
      expect(csv.text).toContain(`"'=HYPERLINK(""http://evil.example"",""Click"")"`);
      expect(csv.text).not.toMatch(/(^|,)"=HYPERLINK/m);
      expect(csv.text).toContain(`"'+9198`);
    });

    it('shows sessions, clients and commission per trainer', async () => {
      const ownerView = await ok<Json[]>(owner, 'trainers', `?from=${d(-1)}&to=${today}`);
      expect(ownerView.data).toEqual([
        expect.objectContaining({
          sessions: 2,
          clients: 1,
          voidedSessions: 0,
          assignedMembers: 1,
          commissionPaise: 60000,
          active: true,
        }),
      ]);
      expect(ownerView.meta.totals).toEqual({ sessions: 2, commissionPaise: 60000 });
      const managerView = await ok<Json[]>(manager, 'trainers', `?from=${today}&to=${today}`);
      expect(managerView.data[0]).toMatchObject({ sessions: 1, commissionPaise: 30000 });
      // The sessions were sold at Main; North's manager sees no trainer activity.
      expect((await ok<Json[]>(northManager, 'trainers', `?from=${d(-1)}`)).data).toEqual([]);
    });
  });

  describe('dashboard', () => {
    it("gives today's and this month's numbers, matching the detailed endpoints", async () => {
      const { data, meta } = await ok<Record<string, Json>>(owner, 'dashboard');
      expect(meta).toMatchObject({ from: monthFrom, to: today, timezone: 'Asia/Kolkata' });
      const dues = await request(app).get(g('/dues')).set('Authorization', owner.auth);
      const due = (dues.body as { meta: { total: number; totalDuePaise: number } }).meta;
      const inMonth = (date: string) => (date >= monthFrom ? 1 : 0);
      expect(data).toEqual({
        collections: {
          todayNetPaise: 430000,
          monthCollectedPaise: 450000,
          monthRefundedPaise: 20000,
          monthNetPaise: 430000,
        },
        expenses: { monthPaise: 5071800 },
        dues: { totalDuePaise: due.totalDuePaise, sales: due.total },
        members: { running: 6, frozen: 1, expiringSoon: 1, newThisMonth: inMonth(d(-200)) * 9 },
        sales: { monthCount: 11, monthRevenuePaise: 1700000 },
        attendance: { todayVisits: 3, monthVisits: 3 + inMonth(d(-3)) + inMonth(d(-20)) },
        pt: { monthSessions: 1 + inMonth(d(-1)) },
      });
      expect(due.totalDuePaise).toBe(1700000 - 230000);
    });

    it('scopes the dashboard to a branch', async () => {
      const { data, meta } = await ok<Record<string, Json>>(
        owner,
        'dashboard',
        `?branchId=${north}`,
      );
      expect(meta['branchIds']).toEqual([north]);
      expect(data['collections']).toMatchObject({ todayNetPaise: 100000 });
      expect(data['members']).toMatchObject({ running: 1, frozen: 0 });
      expect(data['expenses']).toEqual({ monthPaise: 11800 });
    });
  });

  describe('access', () => {
    const names = [
      'dashboard',
      'collections',
      'profit-and-loss',
      'gst',
      'memberships',
      'plans',
      'attendance',
      'inactive-members',
      'trainers',
    ];

    it('is for owners and managers only', async () => {
      for (const name of names) {
        for (const actor of [reception, trainerUser]) {
          const res = await report(actor, name);
          expect(res.status, name).toBe(403);
          expect(errorOf(res).code).toBe('INSUFFICIENT_ROLE');
        }
        expect((await request(app).get(g(`/reports/${name}`))).status).toBe(401);
        // Another gym's owner cannot tell this gym exists.
        const foreign = await report(outsider, name);
        expect(foreign.status).toBe(404);
        expect(errorOf(foreign).code).toBe('GYM_NOT_FOUND');
        expect((await report(manager, name)).status, name).toBe(200);
      }
    });

    it("keeps restricted managers to their branches and refuses other gyms' branches", async () => {
      for (const name of names) {
        const res = await report(northManager, name, `?branchId=${main}`);
        expect(res.status, name).toBe(403);
        expect(errorOf(res).code).toBe('BRANCH_RESTRICTED');
        const foreign = await report(owner, name, `?branchId=${otherBranch}`);
        expect(foreign.status, name).toBe(400);
        expect(errorOf(foreign).code).toBe('INVALID_BRANCH');
      }
    });

    it('validates ranges and rejects unknown parameters', async () => {
      const bad = async (name: string, query: string) => {
        const res = await report(owner, name, query);
        expect(res.status, `${name}${query}`).toBe(400);
        expect(errorOf(res).code).toBe('VALIDATION_ERROR');
      };
      await bad('collections', `?from=${today}&to=${d(-1)}`);
      await bad('collections', `?from=${d(-400)}&to=${today}`);
      // Only `from`: the default `to` (today) makes the range too long.
      await bad('attendance', `?from=${d(-400)}`);
      await bad('memberships', '?groupBy=year');
      await bad('memberships', '?graceDays=91');
      await bad('gst', `?gymId=${gymId}`);
      await bad('dashboard', '?format=csv');
      await bad('inactive-members', '?days=0');
      expect((await report(owner, 'collections', `?from=${d(-365)}&to=${today}`)).status).toBe(200);
    });

    it('never caches reports', async () => {
      const res = await report(owner, 'dashboard');
      expect(res.headers['cache-control']).toBe('no-store');
    });

    it('runs report queries in a read-only transaction', async () => {
      await expect(
        withReportTenant(
          { gymId, userId: owner.id },
          (db) => db.$executeRaw`UPDATE members SET full_name = 'x' WHERE gym_id = ${gymId}::uuid`,
        ),
      ).rejects.toThrow(/read-only transaction/);
    });

    it('the profit and loss service itself refuses roles without payroll:manage', async () => {
      // Unreachable through the API today (only OWNER and MANAGER have reports:read); guards
      // against a future role that gets reports without payroll.
      await expect(
        getProfitAndLoss(
          { gymId, userId: reception.id, staffId: gymId, role: 'RECEPTIONIST', branchIds: null },
          { format: 'json' },
        ),
      ).rejects.toMatchObject({ code: 'INSUFFICIENT_ROLE' });
    });

    // Last: it adds a session, which other tests' totals do not expect.
    it("hides the commission of trainers ranking at or above the caller's role", async () => {
      const coach = await createUser(app);
      const coachStaffId = await addStaff(app, owner, gymId, coach, 'MANAGER');
      await post(owner, `/staff/${coachStaffId}/trainer-profile`, { branchIds: [] });
      await request(app)
        .put(g(`/staff/${coachStaffId}/pay`))
        .set('Authorization', owner.auth)
        .send({ monthlySalaryPaise: null, ptSessionRatePaise: 50000 })
        .expect(200);
      const pkg = (await post(owner, '/pt-packages', {
        name: 'Coach PT',
        sessionCount: 5,
        validityDays: 30,
        pricePaise: 100000,
      })) as { id: string };
      const credit = (await post(owner, `/members/${members['D']}/pt-credits`, {
        packageId: pkg.id,
        trainerStaffId: coachStaffId,
      })) as { id: string };
      await post(coach, `/pt-credits/${credit.id}/sessions`);

      const row = (body: Body<Json[]>) => body.data.find((r) => r['staffId'] === coachStaffId);
      const asOwner = await ok<Json[]>(owner, 'trainers', `?from=${today}&to=${today}`);
      expect(row(asOwner)).toMatchObject({ role: 'MANAGER', sessions: 1, commissionPaise: 50000 });
      const asManager = await ok<Json[]>(manager, 'trainers', `?from=${today}&to=${today}`);
      expect(row(asManager)).toMatchObject({ sessions: 1, commissionPaise: null });
      expect(asManager.meta.totals).toEqual({ sessions: 2, commissionPaise: 30000 });
    });
  });
});
