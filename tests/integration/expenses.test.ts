import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { disconnectDatabase } from '../../src/config/database.js';
import { monthOf, monthStart } from '../../src/modules/expenses/expenses.rules.js';
import { addDays, todayIn } from '../../src/utils/dates.js';
import { captureEmails, dataOf, errorOf } from '../setup/auth-helpers.js';
import { databaseReachable, resetDatabase } from '../setup/db.js';
import {
  addBranch,
  addStaff,
  addTrainer,
  createGym,
  createMember,
  createUser,
  staffIdOf,
  type TestUser,
} from '../setup/gym-helpers.js';

const app = createApp();
const today = () => todayIn('Asia/Kolkata');
const thisMonth = () => monthOf(today());
const lastMonth = () => monthOf(addDays(monthStart(thisMonth()), -1));
const nextMonth = () => monthOf(addDays(monthStart(thisMonth()), 40));

interface Category {
  id: string;
  name: string;
  systemKey: string | null;
  status: string;
}
interface ExpenseBody {
  id: string;
  kind: string;
  amountPaise: number;
  voided: boolean;
  staff: { staffId: string } | null;
  payPeriod: string | null;
}
interface Row {
  staffId: string;
  salaryPaise: number;
  paidPaise: number;
  duePaise: number;
  status: string;
  sessions?: number;
  earnedPaise?: number;
}

describe.skipIf(!databaseReachable)('expenses and payroll (real PostgreSQL)', () => {
  let owner: TestUser;
  let manager: TestUser;
  let reception: TestUser;
  let gymId: string;
  let mainBranch: string;
  let ownerStaffId: string;
  let managerStaffId: string;
  let receptionStaffId: string;
  let categories: Category[];
  let rentId: string;

  const g = (path: string) => `/api/v1/gyms/${gymId}${path}`;
  const as = (actor: TestUser) => ({
    get: (path: string) => request(app).get(g(path)).set('Authorization', actor.auth),
    post: (path: string, body: Record<string, unknown>) =>
      request(app).post(g(path)).set('Authorization', actor.auth).send(body),
    put: (path: string, body: Record<string, unknown>) =>
      request(app).put(g(path)).set('Authorization', actor.auth).send(body),
    patch: (path: string, body: Record<string, unknown>) =>
      request(app).patch(g(path)).set('Authorization', actor.auth).send(body),
  });
  const expense = (extra: Record<string, unknown> = {}) => ({
    branchId: mainBranch,
    categoryId: rentId,
    amountPaise: 50000,
    method: 'CASH',
    description: 'Water cans',
    ...extra,
  });
  const record = async (actor: TestUser, extra: Record<string, unknown> = {}) => {
    const res = await as(actor).post('/expenses', expense(extra));
    expect(res.status).toBe(201);
    return dataOf(res) as unknown as ExpenseBody;
  };
  const payout = (actor: TestUser, kind: 'salary' | 'commission', body: Record<string, unknown>) =>
    as(actor).post(`/payroll/${kind}-payouts`, {
      branchId: mainBranch,
      month: thisMonth(),
      method: 'BANK_TRANSFER',
      ...body,
    });
  const rows = async (actor: TestUser, path: string) => {
    const res = await as(actor).get(path);
    expect(res.status).toBe(200);
    return res.body as { data: Row[]; meta: { totals: Record<string, number> } };
  };
  const rowOf = (list: { data: Row[] }, staffId: string) =>
    list.data.find((r) => r.staffId === staffId);
  const listIds = async (actor: TestUser, query = '') => {
    const res = await as(actor).get(`/expenses${query}`);
    expect(res.status).toBe(200);
    return (res.body as { data: ExpenseBody[] }).data.map((e) => e.id);
  };

  beforeEach(async () => {
    await resetDatabase();
    captureEmails();
    owner = await createUser(app);
    ({ gymId, branchId: mainBranch } = await createGym(app, owner));
    ownerStaffId = await staffIdOf(app, owner, gymId, owner.id);
    manager = await createUser(app);
    managerStaffId = await addStaff(app, owner, gymId, manager, 'MANAGER');
    reception = await createUser(app);
    receptionStaffId = await addStaff(app, owner, gymId, reception, 'RECEPTIONIST');
    categories = dataOf(await as(owner).get('/expense-categories')) as unknown as Category[];
    rentId = categories.find((c) => c.name === 'Rent')?.id ?? '';
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await disconnectDatabase();
  });

  describe('categories', () => {
    it('seeds defaults for a new gym, including the two system categories', () => {
      expect(categories.map((c) => c.name)).toEqual([
        'Rent',
        'Electricity',
        'Equipment',
        'Maintenance',
        'Marketing',
        'Supplies',
        'Salaries',
        'Trainer commission',
        'Other',
      ]);
      expect(categories.filter((c) => c.systemKey).map((c) => c.systemKey)).toEqual([
        'SALARY',
        'PT_COMMISSION',
      ]);
    });

    it('adds, renames and archives; names are unique ignoring case; system ones stay', async () => {
      const created = await as(manager).post('/expense-categories', { name: 'Water' });
      expect(created.status).toBe(201);
      const waterId = (dataOf(created) as { id: string }).id;
      expect(errorOf(await as(manager).post('/expense-categories', { name: 'water' })).code).toBe(
        'EXPENSE_CATEGORY_NAME_TAKEN',
      );
      expect(
        errorOf(await as(manager).patch(`/expense-categories/${waterId}`, { name: 'RENT' })).code,
      ).toBe('EXPENSE_CATEGORY_NAME_TAKEN');
      const archived = await as(manager).patch(`/expense-categories/${waterId}`, {
        status: 'ARCHIVED',
      });
      expect(dataOf(archived)).toMatchObject({ status: 'ARCHIVED' });
      expect(
        errorOf(await as(reception).post('/expenses', expense({ categoryId: waterId }))).code,
      ).toBe('CATEGORY_ARCHIVED');

      const salaries = categories.find((c) => c.systemKey === 'SALARY')?.id ?? '';
      const res = await as(owner).patch(`/expense-categories/${salaries}`, { status: 'ARCHIVED' });
      expect(errorOf(res).code).toBe('SYSTEM_CATEGORY');
      // Renaming a system category is fine.
      expect(
        (await as(owner).patch(`/expense-categories/${salaries}`, { name: 'Payroll' })).status,
      ).toBe(200);
    });

    it('front desk reads but cannot manage; branch-restricted managers cannot change them', async () => {
      expect((await as(reception).get('/expense-categories')).status).toBe(200);
      expect(errorOf(await as(reception).post('/expense-categories', { name: 'X' })).code).toBe(
        'INSUFFICIENT_ROLE',
      );
      const other = await addBranch(app, owner, gymId, 'Second');
      const local = await createUser(app);
      await addStaff(app, owner, gymId, local, 'MANAGER', [other]);
      expect(errorOf(await as(local).post('/expense-categories', { name: 'X' })).code).toBe(
        'BRANCH_RESTRICTED',
      );
    });
  });

  describe('recording expenses', () => {
    it('records a general expense dated in the branch time zone', async () => {
      const res = await as(manager).post(
        '/expenses',
        expense({ amountPaise: 1180000, gstPaise: 180000, payee: 'Landlord', reference: 'INV-9' }),
      );
      expect(res.status).toBe(201);
      expect(dataOf(res)).toMatchObject({
        kind: 'GENERAL',
        branchId: mainBranch,
        categoryId: rentId,
        categoryName: 'Rent',
        staff: null,
        payPeriod: null,
        amountPaise: 1180000,
        gstPaise: 180000,
        payee: 'Landlord',
        reference: 'INV-9',
        spentOn: today(),
        recordedBy: { userId: manager.id },
        voided: false,
      });
    });

    it('rejects system, unknown and foreign categories, bad GST and bad dates', async () => {
      const salaries = categories.find((c) => c.systemKey === 'SALARY')?.id ?? '';
      expect(
        errorOf(await as(owner).post('/expenses', expense({ categoryId: salaries }))).code,
      ).toBe('SYSTEM_CATEGORY');
      const outsider = await createUser(app);
      const { gymId: otherGym } = await createGym(app, outsider, 'Other Gym');
      const foreign = (
        dataOf(
          await request(app)
            .get(`/api/v1/gyms/${otherGym}/expense-categories`)
            .set('Authorization', outsider.auth),
        ) as unknown as Category[]
      )[0]?.id;
      expect(
        errorOf(await as(owner).post('/expenses', expense({ categoryId: foreign }))).code,
      ).toBe('INVALID_CATEGORY');
      expect((await as(owner).post('/expenses', expense({ gstPaise: 50001 }))).status).toBe(400);
      const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();
      expect((await as(owner).post('/expenses', expense({ paidAt: future }))).status).toBe(400);
      const old = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000).toISOString();
      expect((await as(owner).post('/expenses', expense({ paidAt: old }))).status).toBe(400);
    });

    it('caps front-desk expenses at the petty cash limit, which the owner sets', async () => {
      expect((await as(reception).post('/expenses', expense({ amountPaise: 200000 }))).status).toBe(
        201,
      );
      const over = await as(reception).post('/expenses', expense({ amountPaise: 200001 }));
      expect(over.status).toBe(403);
      expect(errorOf(over).code).toBe('PETTY_CASH_LIMIT');
      expect((over.body as { error: { details: unknown[] } }).error.details).toEqual([
        { limitPaise: 200000 },
      ]);
      // Managers are not capped.
      expect((await as(manager).post('/expenses', expense({ amountPaise: 5000000 }))).status).toBe(
        201,
      );

      const updated = await request(app)
        .patch(`/api/v1/gyms/${gymId}`)
        .set('Authorization', owner.auth)
        .send({ pettyCashLimitPaise: 500000 });
      expect(dataOf(updated)).toMatchObject({ pettyCashLimitPaise: 500000 });
      expect((await as(reception).post('/expenses', expense({ amountPaise: 500000 }))).status).toBe(
        201,
      );
    });

    it('trainers have no access to expenses', async () => {
      const trainer = await addTrainer(app, owner, gymId);
      expect(errorOf(await as(trainer.user).get('/expenses')).code).toBe('INSUFFICIENT_ROLE');
      expect(errorOf(await as(trainer.user).post('/expenses', expense())).code).toBe(
        'INSUFFICIENT_ROLE',
      );
    });
  });

  describe('visibility and voids', () => {
    it('front desk sees only what they recorded; managers see all; totals skip voided', async () => {
      const mine = await record(reception, { amountPaise: 10000 });
      const theirs = await record(manager, { amountPaise: 70000 });
      expect(await listIds(reception)).toEqual([mine.id]);
      expect(errorOf(await as(reception).get(`/expenses/${theirs.id}`)).code).toBe(
        'EXPENSE_NOT_FOUND',
      );
      expect((await listIds(manager)).sort()).toEqual([mine.id, theirs.id].sort());

      expect(
        errorOf(await as(reception).post(`/expenses/${mine.id}/void`, { reason: 'x' })).code,
      ).toBe('INSUFFICIENT_ROLE');
      const voided = await as(manager).post(`/expenses/${theirs.id}/void`, { reason: 'Twice' });
      expect(dataOf(voided)).toMatchObject({ voided: true, voidReason: 'Twice' });
      expect(
        errorOf(await as(manager).post(`/expenses/${theirs.id}/void`, { reason: 'x' })).code,
      ).toBe('EXPENSE_ALREADY_VOIDED');

      const live = await as(owner).get('/expenses');
      expect((live.body as { data: unknown[] }).data).toHaveLength(1);
      expect((live.body as { meta: { summary: unknown } }).meta.summary).toEqual({
        totalPaise: 10000,
        gstPaise: 0,
      });
      expect(await listIds(owner, '?status=VOIDED')).toEqual([theirs.id]);
      expect((await listIds(owner, `?categoryId=${rentId}&status=ALL`)).length).toBe(2);
    });

    it('keeps branch-restricted staff to their branches', async () => {
      const other = await addBranch(app, owner, gymId, 'Second');
      const local = await createUser(app);
      await addStaff(app, owner, gymId, local, 'MANAGER', [other]);
      const atMain = await record(owner);
      const atOther = await record(local, { branchId: other });
      expect(errorOf(await as(local).post('/expenses', expense())).code).toBe('BRANCH_RESTRICTED');
      expect(await listIds(local)).toEqual([atOther.id]);
      expect(errorOf(await as(local).get(`/expenses?branchId=${mainBranch}`)).code).toBe(
        'BRANCH_RESTRICTED',
      );
      expect(errorOf(await as(local).get(`/expenses/${atMain.id}`)).code).toBe('EXPENSE_NOT_FOUND');
      expect(
        errorOf(await as(local).post(`/expenses/${atMain.id}/void`, { reason: 'x' })).code,
      ).toBe('EXPENSE_NOT_FOUND');
    });
  });

  describe('pay settings', () => {
    it('managers set pay for staff below them, never their own or a peer', async () => {
      const set = await as(manager).put(`/staff/${receptionStaffId}/pay`, {
        monthlySalaryPaise: 2000000,
        ptSessionRatePaise: null,
      });
      expect(set.status).toBe(200);
      expect(dataOf(set)).toMatchObject({
        staffId: receptionStaffId,
        role: 'RECEPTIONIST',
        monthlySalaryPaise: 2000000,
        ptSessionRatePaise: null,
      });
      expect(dataOf(await as(reception).get(`/staff/${receptionStaffId}/pay`))).toMatchObject({
        monthlySalaryPaise: 2000000,
      });
      const body = { monthlySalaryPaise: 9900000, ptSessionRatePaise: null };
      expect(errorOf(await as(manager).put(`/staff/${managerStaffId}/pay`, body)).code).toBe(
        'SELF_PAY_NOT_ALLOWED',
      );
      expect(errorOf(await as(manager).put(`/staff/${ownerStaffId}/pay`, body)).code).toBe(
        'ROLE_NOT_MANAGEABLE',
      );
      const peer = await createUser(app);
      const peerId = await addStaff(app, owner, gymId, peer, 'MANAGER');
      expect(errorOf(await as(manager).get(`/staff/${peerId}/pay`)).code).toBe(
        'ROLE_NOT_MANAGEABLE',
      );
      expect(errorOf(await as(reception).put(`/staff/${receptionStaffId}/pay`, body)).code).toBe(
        'INSUFFICIENT_ROLE',
      );
      expect(errorOf(await as(reception).get(`/staff/${managerStaffId}/pay`)).code).toBe(
        'INSUFFICIENT_ROLE',
      );
      // Owners may set their own.
      expect((await as(owner).put(`/staff/${ownerStaffId}/pay`, body)).status).toBe(200);
      // Pay is not part of the HR profile.
      const profile = dataOf(await as(owner).get(`/staff/${receptionStaffId}/profile`));
      expect(profile).not.toHaveProperty('monthlySalaryPaise');
    });

    it('refuses revoked staff and staff outside a restricted manager’s branches', async () => {
      const other = await addBranch(app, owner, gymId, 'Second');
      const local = await createUser(app);
      await addStaff(app, owner, gymId, local, 'MANAGER', [other]);
      const body = { monthlySalaryPaise: 1, ptSessionRatePaise: null };
      expect(errorOf(await as(local).put(`/staff/${receptionStaffId}/pay`, body)).code).toBe(
        'STAFF_NOT_FOUND',
      );
      // Nor see or pay them through payroll, even at the manager's own branch.
      expect(
        errorOf(
          await payout(local, 'salary', {
            staffId: receptionStaffId,
            amountPaise: 1,
            branchId: other,
          }),
        ).code,
      ).toBe('STAFF_NOT_FOUND');
      expect((await rows(local, `/payroll?month=${thisMonth()}`)).data).toEqual([]);
      expect(
        (
          await request(app)
            .delete(g(`/staff/${receptionStaffId}`))
            .set('Authorization', owner.auth)
        ).status,
      ).toBeLessThan(300);
      expect(errorOf(await as(owner).put(`/staff/${receptionStaffId}/pay`, body)).code).toBe(
        'STAFF_NOT_ACTIVE',
      );
    });
  });

  describe('payroll', () => {
    it('shows unpaid salaries and records payouts as expenses', async () => {
      await as(owner).put(`/staff/${receptionStaffId}/pay`, {
        monthlySalaryPaise: 2500000,
        ptSessionRatePaise: null,
      });
      let payroll = await rows(manager, `/payroll?month=${thisMonth()}`);
      // Managers see staff below them only.
      expect(payroll.data.map((r) => r.staffId)).toEqual([receptionStaffId]);
      expect(rowOf(payroll, receptionStaffId)).toMatchObject({
        salaryPaise: 2500000,
        paidPaise: 0,
        duePaise: 2500000,
        status: 'UNPAID',
      });

      const first = await payout(manager, 'salary', {
        staffId: receptionStaffId,
        amountPaise: 1000000,
      });
      expect(first.status).toBe(201);
      const firstBody = dataOf(first) as unknown as ExpenseBody;
      expect(dataOf(first)).toMatchObject({
        kind: 'SALARY',
        categoryName: 'Salaries',
        staff: { staffId: receptionStaffId },
        payPeriod: thisMonth(),
        description: `Salary for ${thisMonth()}`,
        amountPaise: 1000000,
      });
      payroll = await rows(manager, `/payroll?month=${thisMonth()}`);
      expect(rowOf(payroll, receptionStaffId)).toMatchObject({
        paidPaise: 1000000,
        duePaise: 1500000,
        status: 'PARTIALLY_PAID',
      });
      await payout(owner, 'salary', { staffId: receptionStaffId, amountPaise: 1500000 });
      payroll = await rows(owner, `/payroll?month=${thisMonth()}`);
      expect(rowOf(payroll, receptionStaffId)).toMatchObject({ status: 'PAID', duePaise: 0 });
      // Owners see everyone, including themselves (no salary set: NOT_DUE).
      expect(rowOf(payroll, ownerStaffId)).toMatchObject({ status: 'NOT_DUE' });

      // Voiding a payout puts the amount back as due.
      await as(owner).post(`/expenses/${firstBody.id}/void`, { reason: 'Wrong amount' });
      payroll = await rows(owner, `/payroll?month=${thisMonth()}`);
      expect(rowOf(payroll, receptionStaffId)).toMatchObject({
        paidPaise: 1500000,
        status: 'PARTIALLY_PAID',
      });

      // Staff added this month were not employed last month.
      expect((await rows(owner, `/payroll?month=${lastMonth()}`)).data).toEqual([]);
    });

    it('refuses self payouts, higher ranks, future months; hides payouts from the desk', async () => {
      expect(
        errorOf(await payout(manager, 'salary', { staffId: managerStaffId, amountPaise: 1 })).code,
      ).toBe('SELF_PAYOUT_NOT_ALLOWED');
      expect(
        errorOf(await payout(manager, 'salary', { staffId: ownerStaffId, amountPaise: 1 })).code,
      ).toBe('ROLE_NOT_MANAGEABLE');
      expect(
        (
          await payout(owner, 'salary', {
            staffId: receptionStaffId,
            amountPaise: 1,
            month: nextMonth(),
          })
        ).status,
      ).toBe(400);
      expect(
        errorOf(await payout(reception, 'salary', { staffId: receptionStaffId, amountPaise: 1 }))
          .code,
      ).toBe('INSUFFICIENT_ROLE');

      // The owner pays the manager: the manager cannot see that payout in expense lists.
      const toManager = await payout(owner, 'salary', { staffId: managerStaffId, amountPaise: 3 });
      const toReception = await payout(owner, 'salary', {
        staffId: receptionStaffId,
        amountPaise: 2,
      });
      const managerPayout = (dataOf(toManager) as { id: string }).id;
      const receptionPayout = (dataOf(toReception) as { id: string }).id;
      expect(await listIds(manager)).toEqual([receptionPayout]);
      expect(errorOf(await as(manager).get(`/expenses/${managerPayout}`)).code).toBe(
        'EXPENSE_NOT_FOUND',
      );
      expect(await listIds(reception)).toEqual([]);
      expect((await listIds(owner)).sort()).toEqual([managerPayout, receptionPayout].sort());
      expect(await listIds(owner, `?kind=SALARY&staffId=${managerStaffId}`)).toEqual([
        managerPayout,
      ]);
    });

    it('snapshots PT commission per session and builds the monthly statement', async () => {
      const trainer = await addTrainer(app, owner, gymId);
      const memberId = await createMember(app, owner, gymId, mainBranch);
      const pkg = await as(owner).post('/pt-packages', {
        name: '10 PT',
        sessionCount: 10,
        validityDays: 30,
        pricePaise: 1000000,
        gstRateBps: 0,
      });
      const credit = await as(owner).post(`/members/${memberId}/pt-credits`, {
        packageId: (dataOf(pkg) as { id: string }).id,
        trainerStaffId: trainer.staffId,
      });
      const creditId = (dataOf(credit) as { id: string }).id;
      const log = async () => {
        const res = await as(trainer.user).post(`/pt-credits/${creditId}/sessions`, {});
        expect(res.status).toBe(201);
      };

      await log(); // no rate yet: 0
      await as(manager).put(`/staff/${trainer.staffId}/pay`, {
        monthlySalaryPaise: null,
        ptSessionRatePaise: 30000,
      });
      await log();
      await as(manager).put(`/staff/${trainer.staffId}/pay`, {
        monthlySalaryPaise: null,
        ptSessionRatePaise: 50000,
      });
      await log();

      let statement = await rows(manager, `/pt-commission?month=${thisMonth()}`);
      expect(rowOf(statement, trainer.staffId)).toMatchObject({
        ratePaise: 50000,
        sessions: 3,
        earnedPaise: 80000,
        paidPaise: 0,
        status: 'UNPAID',
      });

      // Voiding a session removes its commission.
      const detail = dataOf(await as(owner).get(`/pt-credits/${creditId}`)) as unknown as {
        sessions: { id: string }[];
      };
      const sessionId = detail.sessions[0]?.id ?? '';
      expect(
        (
          await as(owner).post(`/pt-credits/${creditId}/sessions/${sessionId}/void`, {
            reason: 'Mistake',
          })
        ).status,
      ).toBe(200);
      const paid = await payout(manager, 'commission', {
        staffId: trainer.staffId,
        amountPaise: 30000,
        note: 'First half',
      });
      expect(dataOf(paid)).toMatchObject({
        kind: 'PT_COMMISSION',
        categoryName: 'Trainer commission',
        description: `PT commission for ${thisMonth()}: First half`,
      });
      statement = await rows(manager, `/pt-commission?month=${thisMonth()}`);
      const row = rowOf(statement, trainer.staffId);
      expect(row?.sessions).toBe(2);
      expect(row).toMatchObject({ paidPaise: 30000 });
      expect(row?.duePaise).toBe((row?.earnedPaise ?? 0) - 30000);

      // The trainer sees their own pay, and nobody else's.
      const mine = dataOf(await as(trainer.user).get(`/my-pay?month=${thisMonth()}`));
      expect(mine).toMatchObject({
        month: thisMonth(),
        salary: { monthlySalaryPaise: null, salaryPaise: 0, status: 'NOT_DUE' },
        commission: { ratePaise: 50000, earnedPaise: row?.earnedPaise, paidPaise: 30000 },
      });
      expect(errorOf(await as(trainer.user).get(`/pt-commission?month=${thisMonth()}`)).code).toBe(
        'INSUFFICIENT_ROLE',
      );
      expect((await as(trainer.user).get('/my-pay?month=2026-13')).status).toBe(400);
    });
  });
});
