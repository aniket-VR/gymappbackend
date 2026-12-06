import { type TenantDb, withTenant } from '../../config/tenancy.js';
import type { GymRole } from '../../generated/prisma/client.js';
import { canAccessBranch, type TenantContext } from '../../middlewares/requireGymPermission.js';
import { fromCalendarDate, todayIn } from '../../utils/dates.js';
import { AppError, BadRequestError, ConflictError, NotFoundError } from '../../utils/errors.js';
import { resolvePaidAt } from '../../utils/paid-at.js';
import { type PaginationMeta, toSkipTake } from '../../utils/pagination.js';
import { findGymById } from '../gyms/gyms.repository.js';
import { assertBranchInScope, loadOpenBranch } from '../members/members.service.js';
import { canManageRole, GYM_ROLES, hasPermission } from '../roles/roles.permissions.js';
import { findCategory } from './expense-categories.repository.js';
import * as repository from './expenses.repository.js';
import { EXPENSE_BACKDATE_DAYS } from './expenses.rules.js';
import { type ExpenseData, toExpenseData } from './expenses.types.js';
import type {
  ListExpensesQuery,
  RecordExpenseBody,
  VoidExpenseBody,
} from './expenses.validation.js';

export const expenseNotFound = () => new NotFoundError('Expense not found', 'EXPENSE_NOT_FOUND');

/** With expenses:manage the caller sees every expense at their branches; otherwise only their own. */
const managesExpenses = (tenant: TenantContext) => hasPermission(tenant.role, 'expenses:manage');

/** Roles whose payouts (salary, commission) the caller may see: those ranking below theirs. */
export const payoutRolesFor = (role: GymRole): GymRole[] =>
  GYM_ROLES.filter((target) => canManageRole(role, target));

/**
 * What of the expense table the caller may see, beyond branch scope:
 *  - without expenses:manage (front desk): only GENERAL expenses they recorded themselves;
 *  - managers: every GENERAL expense, and payouts to staff ranking below them;
 *  - owners: everything.
 */
function visibilityWhere(tenant: TenantContext): repository.ExpenseWhere['AND'] {
  if (!managesExpenses(tenant)) return [{ kind: 'GENERAL', recordedById: tenant.userId }];
  if (tenant.role === 'OWNER') return [];
  return [
    {
      OR: [{ kind: 'GENERAL' }, { staff: { role: { in: payoutRolesFor(tenant.role) } } }],
    },
  ];
}

function isVisible(tenant: TenantContext, row: repository.ExpenseWithDetails): boolean {
  if (!canAccessBranch(tenant, row.branchId)) return false;
  if (!managesExpenses(tenant)) return row.kind === 'GENERAL' && row.recordedById === tenant.userId;
  if (row.kind === 'GENERAL' || tenant.role === 'OWNER') return true;
  return row.staff !== null && canManageRole(tenant.role, row.staff.role);
}

async function loadVisibleExpense(db: TenantDb, tenant: TenantContext, expenseId: string) {
  const row = await repository.findExpense(db, tenant.gymId, expenseId);
  if (!row || !isVisible(tenant, row)) throw expenseNotFound();
  return row;
}

/** The branch money was paid out at: in the caller's scope and open. */
export async function spendBranch(db: TenantDb, tenant: TenantContext, branchId: string) {
  assertBranchInScope(tenant, branchId);
  return loadOpenBranch(db, tenant.gymId, branchId);
}

/** Records a general expense (rent, a bill, petty cash...). */
export async function recordExpense(
  tenant: TenantContext,
  input: RecordExpenseBody,
): Promise<ExpenseData> {
  const paidAt = resolvePaidAt(input.paidAt, EXPENSE_BACKDATE_DAYS);
  return withTenant(tenant, async (db) => {
    const branch = await spendBranch(db, tenant, input.branchId);
    const category = await findCategory(db, tenant.gymId, input.categoryId);
    if (!category) {
      throw new BadRequestError('This category does not belong to the gym', 'INVALID_CATEGORY');
    }
    if (category.systemKey) {
      throw new BadRequestError(
        'Salary and commission payouts are recorded through payroll',
        'SYSTEM_CATEGORY',
      );
    }
    if (category.status !== 'ACTIVE') {
      throw new ConflictError('This category is archived', 'CATEGORY_ARCHIVED');
    }
    if (!managesExpenses(tenant)) {
      const gym = await findGymById(tenant.gymId, db);
      if (!gym) throw new NotFoundError('Gym not found', 'GYM_NOT_FOUND');
      if (input.amountPaise > gym.pettyCashLimitPaise) {
        throw new AppError(
          403,
          'PETTY_CASH_LIMIT',
          `Expenses above ${gym.pettyCashLimitPaise} paise need a manager`,
          [{ limitPaise: gym.pettyCashLimitPaise }],
        );
      }
    }
    const created = await repository.createExpense(db, {
      gymId: tenant.gymId,
      branchId: branch.id,
      categoryId: category.id,
      kind: 'GENERAL',
      staffId: null,
      payPeriod: null,
      amountPaise: input.amountPaise,
      gstPaise: input.gstPaise,
      method: input.method,
      payee: input.payee ?? null,
      description: input.description,
      reference: input.reference ?? null,
      paidAt,
      spentOn: fromCalendarDate(todayIn(branch.timezone, paidAt)),
      recordedById: tenant.userId,
    });
    return toExpenseData(created);
  });
}

export async function getExpense(tenant: TenantContext, expenseId: string): Promise<ExpenseData> {
  return toExpenseData(await withTenant(tenant, (db) => loadVisibleExpense(db, tenant, expenseId)));
}

/** Voids an expense or payout entered by mistake; it stays listed as voided. */
export async function voidExpense(
  tenant: TenantContext,
  expenseId: string,
  input: VoidExpenseBody,
): Promise<ExpenseData> {
  return withTenant(tenant, async (db) => {
    await loadVisibleExpense(db, tenant, expenseId);
    const marked = await repository.markVoided(db, tenant.gymId, expenseId, {
      voidedById: tenant.userId,
      voidReason: input.reason,
    });
    if (!marked) {
      throw new ConflictError('This expense is already voided', 'EXPENSE_ALREADY_VOIDED');
    }
    return toExpenseData(await loadVisibleExpense(db, tenant, expenseId));
  });
}

/** Expenses at the caller's branches, newest first, with live totals for the filters. */
export async function listExpenses(
  tenant: TenantContext,
  query: ListExpensesQuery,
): Promise<{
  data: ExpenseData[];
  meta: PaginationMeta & { summary: { totalPaise: number; gstPaise: number } };
}> {
  if (query.branchId) assertBranchInScope(tenant, query.branchId);
  const where: repository.ExpenseWhere = {
    gymId: tenant.gymId,
    AND: visibilityWhere(tenant),
    ...(query.branchId
      ? { branchId: query.branchId }
      : tenant.branchIds
        ? { branchId: { in: tenant.branchIds } }
        : {}),
    ...(query.categoryId ? { categoryId: query.categoryId } : {}),
    ...(query.kind ? { kind: query.kind } : {}),
    ...(query.staffId ? { staffId: query.staffId } : {}),
    ...(query.from || query.to
      ? {
          spentOn: {
            ...(query.from ? { gte: fromCalendarDate(query.from) } : {}),
            ...(query.to ? { lte: fromCalendarDate(query.to) } : {}),
          },
        }
      : {}),
  };
  const statusFilter =
    query.status === 'LIVE'
      ? { voidedAt: null }
      : query.status === 'VOIDED'
        ? { voidedAt: { not: null } }
        : {};
  const { items, total, sums } = await withTenant(tenant, async (db) => ({
    ...(await repository.listExpenses(db, { ...where, ...statusFilter }, toSkipTake(query))),
    sums: await repository.sumLive(db, where),
  }));
  return {
    data: items.map(toExpenseData),
    meta: {
      page: query.page,
      pageSize: query.pageSize,
      total,
      summary: { totalPaise: sums.amountPaise, gstPaise: sums.gstPaise },
    },
  };
}
