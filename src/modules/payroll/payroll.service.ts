import { type TenantDb, withTenant } from '../../config/tenancy.js';
import type { TenantContext } from '../../middlewares/requireGymPermission.js';
import { dateString, fromCalendarDate, todayIn } from '../../utils/dates.js';
import { ConflictError, ForbiddenError, ValidationError } from '../../utils/errors.js';
import { resolvePaidAt } from '../../utils/paid-at.js';
import { findSystemCategory } from '../expenses/expense-categories.repository.js';
import { createExpense } from '../expenses/expenses.repository.js';
import {
  EXPENSE_BACKDATE_DAYS,
  employedDuring,
  monthEnd,
  monthOf,
  monthStart,
  type PayMonth,
  payoutStatus,
} from '../expenses/expenses.rules.js';
import { spendBranch } from '../expenses/expenses.service.js';
import { type ExpenseData, toExpenseData } from '../expenses/expenses.types.js';
import { canManageRole, hasPermission } from '../roles/roles.permissions.js';
import {
  accessBranchesOf,
  assertBranchScope,
  assertCanManageRole,
  isWithinBranchScope,
  staffNotFound,
} from '../staff/staff.guards.js';
import * as repository from './payroll.repository.js';
import type { StaffWithPay } from './payroll.repository.js';
import type {
  CommissionRow,
  MyPayData,
  PayrollRow,
  PayTotals,
  StaffPayData,
} from './payroll.types.js';
import type { PayoutBody, UpdatePayBody } from './payroll.validation.js';

function toStaffPayData(staff: StaffWithPay): StaffPayData {
  return {
    staffId: staff.id,
    fullName: staff.user.fullName,
    role: staff.role,
    monthlySalaryPaise: staff.staffProfile?.monthlySalaryPaise ?? null,
    ptSessionRatePaise: staff.staffProfile?.ptSessionRatePaise ?? null,
    updatedAt: staff.staffProfile?.updatedAt.toISOString() ?? null,
  };
}

/**
 * Whose pay the caller may see and pay out: staff ranking below them (owners: anyone) within
 * their branches. Others look like they do not exist, as for HR records.
 */
function isPayVisible(tenant: TenantContext, staff: StaffWithPay): boolean {
  return (
    hasPermission(tenant.role, 'payroll:manage') &&
    canManageRole(tenant.role, staff.role) &&
    isWithinBranchScope(tenant, accessBranchesOf(staff))
  );
}

/** Employed during the month: joined (or added) by its end, not gone before its start. */
function wasEmployed(staff: StaffWithPay, month: PayMonth): boolean {
  const joinedOn = staff.staffProfile?.joinedOn ?? staff.createdAt;
  const leftOn =
    staff.staffProfile?.leftOn ?? (staff.status === 'REVOKED' ? staff.revokedAt : null);
  return employedDuring(month, dateString(joinedOn), leftOn ? dateString(leftOn) : null);
}

const salaryFor = (staff: StaffWithPay, month: PayMonth) =>
  wasEmployed(staff, month) ? (staff.staffProfile?.monthlySalaryPaise ?? 0) : 0;

const totalsOf = (rows: { earned: number; paid: number }[]): PayTotals => ({
  earnedPaise: rows.reduce((sum, r) => sum + r.earned, 0),
  paidPaise: rows.reduce((sum, r) => sum + r.paid, 0),
  duePaise: rows.reduce((sum, r) => sum + Math.max(0, r.earned - r.paid), 0),
});

/** A staff member's pay settings: your own, or (payroll:manage) someone you may manage. */
export async function getStaffPay(tenant: TenantContext, staffId: string): Promise<StaffPayData> {
  return withTenant(tenant, async (db) => {
    const staff = await repository.findStaffWithPay(db, tenant.gymId, staffId);
    if (!staff) throw staffNotFound();
    if (staff.id === tenant.staffId) return toStaffPayData(staff);
    if (!hasPermission(tenant.role, 'payroll:manage')) {
      throw new ForbiddenError('Your role cannot view pay', 'INSUFFICIENT_ROLE');
    }
    if (!isWithinBranchScope(tenant, accessBranchesOf(staff))) throw staffNotFound();
    assertCanManageRole(tenant, staff.role);
    return toStaffPayData(staff);
  });
}

/** Sets salary and PT commission rate. Never your own, unless you are an owner. */
export async function updateStaffPay(
  tenant: TenantContext,
  staffId: string,
  input: UpdatePayBody,
): Promise<StaffPayData> {
  return withTenant(tenant, async (db) => {
    const staff = await repository.findStaffWithPay(db, tenant.gymId, staffId);
    if (!staff) throw staffNotFound();
    if (staff.id === tenant.staffId) {
      if (tenant.role !== 'OWNER') {
        throw new ForbiddenError('You cannot change your own pay', 'SELF_PAY_NOT_ALLOWED');
      }
    } else {
      if (!isWithinBranchScope(tenant, accessBranchesOf(staff))) throw staffNotFound();
      assertCanManageRole(tenant, staff.role);
      assertBranchScope(tenant, accessBranchesOf(staff));
    }
    if (staff.status !== 'ACTIVE') {
      throw new ConflictError('This staff member no longer works here', 'STAFF_NOT_ACTIVE');
    }
    await repository.setPay(db, tenant.gymId, staffId, {
      monthlySalaryPaise: input.monthlySalaryPaise,
      ptSessionRatePaise: input.ptSessionRatePaise,
    });
    const fresh = await repository.findStaffWithPay(db, tenant.gymId, staffId);
    if (!fresh) throw staffNotFound();
    return toStaffPayData(fresh);
  });
}

/** Salaries for a month: everyone the caller may pay who was employed then, or was paid for it. */
export async function getPayroll(
  tenant: TenantContext,
  month: PayMonth,
): Promise<{ data: PayrollRow[]; meta: { month: string; totals: PayTotals } }> {
  const period = fromCalendarDate(monthStart(month));
  const { staff, paid } = await withTenant(tenant, async (db) => ({
    staff: await repository.listStaffWithPay(db, tenant.gymId),
    paid: await repository.payoutsByStaff(db, tenant.gymId, 'SALARY', period),
  }));
  const rows = staff
    .filter((s) => isPayVisible(tenant, s) && (wasEmployed(s, month) || paid.has(s.id)))
    .map((s) => {
      const salary = salaryFor(s, month);
      const paidPaise = paid.get(s.id) ?? 0;
      return {
        staffId: s.id,
        fullName: s.user.fullName,
        role: s.role,
        staffStatus: s.status,
        employed: wasEmployed(s, month),
        salaryPaise: salary,
        paidPaise,
        duePaise: Math.max(0, salary - paidPaise),
        status: payoutStatus(salary, paidPaise),
      };
    });
  return {
    data: rows,
    meta: {
      month,
      totals: totalsOf(rows.map((r) => ({ earned: r.salaryPaise, paid: r.paidPaise }))),
    },
  };
}

/** PT commission for a month: per trainer, from the sessions they delivered. */
export async function getCommissionStatement(
  tenant: TenantContext,
  month: PayMonth,
): Promise<{ data: CommissionRow[]; meta: { month: string; totals: PayTotals } }> {
  const range = {
    from: fromCalendarDate(monthStart(month)),
    to: fromCalendarDate(monthEnd(month)),
  };
  const { staff, sessions, paid } = await withTenant(tenant, async (db) => ({
    staff: await repository.listStaffWithPay(db, tenant.gymId),
    sessions: await repository.sessionsByTrainer(db, tenant.gymId, range),
    paid: await repository.payoutsByStaff(db, tenant.gymId, 'PT_COMMISSION', range.from),
  }));
  const rows = staff
    .filter(
      (s) =>
        isPayVisible(tenant, s) &&
        (sessions.has(s.id) ||
          paid.has(s.id) ||
          (s.status === 'ACTIVE' && s.staffProfile?.ptSessionRatePaise != null)),
    )
    .map((s) => {
      const delivered = sessions.get(s.id) ?? { sessions: 0, earnedPaise: 0 };
      const paidPaise = paid.get(s.id) ?? 0;
      return {
        staffId: s.id,
        fullName: s.user.fullName,
        role: s.role,
        ratePaise: s.staffProfile?.ptSessionRatePaise ?? null,
        sessions: delivered.sessions,
        earnedPaise: delivered.earnedPaise,
        paidPaise,
        duePaise: Math.max(0, delivered.earnedPaise - paidPaise),
        status: payoutStatus(delivered.earnedPaise, paidPaise),
      };
    });
  return {
    data: rows,
    meta: {
      month,
      totals: totalsOf(rows.map((r) => ({ earned: r.earnedPaise, paid: r.paidPaise }))),
    },
  };
}

const PAYOUT_LABEL = { SALARY: 'Salary', PT_COMMISSION: 'PT commission' } as const;

/** Records a salary or commission payout as an expense in the matching system category. */
async function recordPayout(
  tenant: TenantContext,
  kind: 'SALARY' | 'PT_COMMISSION',
  input: PayoutBody,
): Promise<ExpenseData> {
  const paidAt = resolvePaidAt(input.paidAt, EXPENSE_BACKDATE_DAYS);
  return withTenant(tenant, async (db: TenantDb) => {
    const staff = await repository.findStaffWithPay(db, tenant.gymId, input.staffId);
    if (!staff) throw staffNotFound();
    if (staff.id === tenant.staffId) {
      if (tenant.role !== 'OWNER') {
        throw new ForbiddenError('You cannot pay yourself', 'SELF_PAYOUT_NOT_ALLOWED');
      }
    } else {
      if (!isWithinBranchScope(tenant, accessBranchesOf(staff))) throw staffNotFound();
      assertCanManageRole(tenant, staff.role);
    }
    const branch = await spendBranch(db, tenant, input.branchId);
    if (input.month > monthOf(todayIn(branch.timezone, paidAt))) {
      throw new ValidationError([
        { location: 'body', path: 'month', message: 'must not be after the month it is paid in' },
      ]);
    }
    const category = await findSystemCategory(db, tenant.gymId, kind);
    if (!category) throw new Error(`gym ${tenant.gymId} has no ${kind} category`);
    const label = `${PAYOUT_LABEL[kind]} for ${input.month}`;
    const created = await createExpense(db, {
      gymId: tenant.gymId,
      branchId: branch.id,
      categoryId: category.id,
      kind,
      staffId: staff.id,
      payPeriod: fromCalendarDate(monthStart(input.month)),
      amountPaise: input.amountPaise,
      gstPaise: 0,
      method: input.method,
      payee: staff.user.fullName.slice(0, 120),
      description: input.note ? `${label}: ${input.note}` : label,
      reference: input.reference ?? null,
      paidAt,
      spentOn: fromCalendarDate(todayIn(branch.timezone, paidAt)),
      recordedById: tenant.userId,
    });
    return toExpenseData(created);
  });
}

export const recordSalaryPayout = (tenant: TenantContext, input: PayoutBody) =>
  recordPayout(tenant, 'SALARY', input);
export const recordCommissionPayout = (tenant: TenantContext, input: PayoutBody) =>
  recordPayout(tenant, 'PT_COMMISSION', input);

/** The caller's own salary and commission for a month. */
export async function getMyPay(tenant: TenantContext, month: PayMonth): Promise<MyPayData> {
  const range = {
    from: fromCalendarDate(monthStart(month)),
    to: fromCalendarDate(monthEnd(month)),
  };
  return withTenant(tenant, async (db) => {
    const me = await repository.findStaffWithPay(db, tenant.gymId, tenant.staffId);
    if (!me) throw staffNotFound();
    const salaryPaid = await repository.payoutsByStaff(
      db,
      tenant.gymId,
      'SALARY',
      range.from,
      me.id,
    );
    const commissionPaid = await repository.payoutsByStaff(
      db,
      tenant.gymId,
      'PT_COMMISSION',
      range.from,
      me.id,
    );
    const sessions = await repository.sessionsByTrainer(db, tenant.gymId, range, me.id);
    const salary = salaryFor(me, month);
    const paid = salaryPaid.get(me.id) ?? 0;
    const delivered = sessions.get(me.id) ?? { sessions: 0, earnedPaise: 0 };
    const commission = commissionPaid.get(me.id) ?? 0;
    return {
      month,
      salary: {
        monthlySalaryPaise: me.staffProfile?.monthlySalaryPaise ?? null,
        salaryPaise: salary,
        paidPaise: paid,
        duePaise: Math.max(0, salary - paid),
        status: payoutStatus(salary, paid),
      },
      commission: {
        ratePaise: me.staffProfile?.ptSessionRatePaise ?? null,
        sessions: delivered.sessions,
        earnedPaise: delivered.earnedPaise,
        paidPaise: commission,
        duePaise: Math.max(0, delivered.earnedPaise - commission),
        status: payoutStatus(delivered.earnedPaise, commission),
      },
    };
  });
}
