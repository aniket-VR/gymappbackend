import type { TenantDb } from '../../config/tenancy.js';
import type { ExpenseKind, PlanStatus, Prisma } from '../../generated/prisma/client.js';
import { DEFAULT_EXPENSE_CATEGORIES } from './expense-categories.defaults.js';

// Tenant table: require a TenantDb, and still filter by gymId explicitly.

export function createDefaultCategories(db: TenantDb, gymId: string) {
  return db.expenseCategory.createMany({
    data: DEFAULT_EXPENSE_CATEGORIES.map((c) => ({ gymId, ...c })),
  });
}

export function findCategory(db: TenantDb, gymId: string, categoryId: string) {
  return db.expenseCategory.findUnique({ where: { gymId_id: { gymId, id: categoryId } } });
}

export function findCategoryByName(db: TenantDb, gymId: string, name: string) {
  return db.expenseCategory.findFirst({
    where: { gymId, name: { equals: name, mode: 'insensitive' } },
    select: { id: true },
  });
}

export function findSystemCategory(
  db: TenantDb,
  gymId: string,
  systemKey: Exclude<ExpenseKind, 'GENERAL'>,
) {
  return db.expenseCategory.findUnique({ where: { gymId_systemKey: { gymId, systemKey } } });
}

export function listCategories(db: TenantDb, gymId: string, status?: PlanStatus) {
  return db.expenseCategory.findMany({
    where: { gymId, ...(status ? { status } : {}) },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
  });
}

export function countActiveCategories(db: TenantDb, gymId: string) {
  return db.expenseCategory.count({ where: { gymId, status: 'ACTIVE' } });
}

export function createCategory(
  db: TenantDb,
  data: Omit<Prisma.ExpenseCategoryUncheckedCreateInput, 'id' | 'systemKey'>,
) {
  return db.expenseCategory.create({ data });
}

export function updateCategory(
  db: TenantDb,
  gymId: string,
  categoryId: string,
  data: Prisma.ExpenseCategoryUpdateInput,
) {
  return db.expenseCategory.update({ where: { gymId_id: { gymId, id: categoryId } }, data });
}
