import { withTenant } from '../../config/tenancy.js';
import type { TenantContext } from '../../middlewares/requireGymPermission.js';
import { ConflictError, ForbiddenError, NotFoundError } from '../../utils/errors.js';
import * as repository from './expense-categories.repository.js';
import { type ExpenseCategoryData, toCategoryData } from './expense-categories.types.js';
import {
  type CreateCategoryBody,
  type ListCategoriesQuery,
  MAX_ACTIVE_EXPENSE_CATEGORIES,
  type UpdateCategoryBody,
} from './expense-categories.validation.js';

export const categoryNotFound = () =>
  new NotFoundError('Expense category not found', 'EXPENSE_CATEGORY_NOT_FOUND');
const nameTaken = () =>
  new ConflictError(
    'This gym already has a category with that name',
    'EXPENSE_CATEGORY_NAME_TAKEN',
  );

/** Categories are gym-wide, so branch-restricted managers cannot change them (like plans). */
function assertGymWide(tenant: TenantContext): void {
  if (tenant.branchIds !== null) {
    throw new ForbiddenError(
      'Expense categories apply to every branch; ask someone with access to all branches',
      'BRANCH_RESTRICTED',
    );
  }
}

const limitReached = () =>
  new ForbiddenError(
    `A gym can have at most ${MAX_ACTIVE_EXPENSE_CATEGORIES} active categories`,
    'EXPENSE_CATEGORY_LIMIT_REACHED',
  );

export async function listCategories(
  tenant: TenantContext,
  query: ListCategoriesQuery,
): Promise<ExpenseCategoryData[]> {
  const rows = await withTenant(tenant, (db) =>
    repository.listCategories(db, tenant.gymId, query.status),
  );
  return rows.map(toCategoryData);
}

export async function createCategory(
  tenant: TenantContext,
  input: CreateCategoryBody,
): Promise<ExpenseCategoryData> {
  assertGymWide(tenant);
  return withTenant(tenant, async (db) => {
    if (await repository.findCategoryByName(db, tenant.gymId, input.name)) throw nameTaken();
    if (
      (await repository.countActiveCategories(db, tenant.gymId)) >= MAX_ACTIVE_EXPENSE_CATEGORIES
    ) {
      throw limitReached();
    }
    return toCategoryData(
      await repository.createCategory(db, {
        gymId: tenant.gymId,
        name: input.name,
        sortOrder: input.sortOrder,
      }),
    );
  });
}

export async function updateCategory(
  tenant: TenantContext,
  categoryId: string,
  input: UpdateCategoryBody,
): Promise<ExpenseCategoryData> {
  assertGymWide(tenant);
  return withTenant(tenant, async (db) => {
    const current = await repository.findCategory(db, tenant.gymId, categoryId);
    if (!current) throw categoryNotFound();
    if (input.status === 'ARCHIVED' && current.systemKey) {
      throw new ConflictError(
        'Salaries and Trainer commission hold payouts and cannot be archived',
        'SYSTEM_CATEGORY',
      );
    }
    if (input.name && input.name.toLowerCase() !== current.name.toLowerCase()) {
      const holder = await repository.findCategoryByName(db, tenant.gymId, input.name);
      if (holder && holder.id !== categoryId) throw nameTaken();
    }
    if (input.status === 'ACTIVE' && current.status === 'ARCHIVED') {
      const active = await repository.countActiveCategories(db, tenant.gymId);
      if (active >= MAX_ACTIVE_EXPENSE_CATEGORIES) throw limitReached();
    }
    return toCategoryData(
      await repository.updateCategory(db, tenant.gymId, categoryId, {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
      }),
    );
  });
}
