import { Router } from 'express';
import { requireGymPermission } from '../../middlewares/requireGymPermission.js';
import { validate } from '../../middlewares/validate.js';
import {
  categoryParamsSchema,
  createCategoryBodySchema,
  listCategoriesQuerySchema,
  updateCategoryBodySchema,
} from './expense-categories.validation.js';
import * as controller from './expenses.controller.js';
import {
  expenseParamsSchema,
  listExpensesQuerySchema,
  recordExpenseBodySchema,
  voidExpenseBodySchema,
} from './expenses.validation.js';

/** Mounted at /gyms/:gymId/expense-categories (behind authenticate). */
export const expenseCategoriesRouter = Router({ mergeParams: true });

expenseCategoriesRouter.get(
  '/',
  requireGymPermission('expenses:read'),
  validate({ query: listCategoriesQuerySchema }),
  controller.listCategories,
);
expenseCategoriesRouter.post(
  '/',
  requireGymPermission('expenses:manage'),
  validate({ body: createCategoryBodySchema }),
  controller.createCategory,
);
expenseCategoriesRouter.patch(
  '/:categoryId',
  requireGymPermission('expenses:manage'),
  validate({ params: categoryParamsSchema, body: updateCategoryBodySchema }),
  controller.updateCategory,
);

/** Mounted at /gyms/:gymId/expenses. */
export const expensesRouter = Router({ mergeParams: true });

expensesRouter.get(
  '/',
  requireGymPermission('expenses:read'),
  validate({ query: listExpensesQuerySchema }),
  controller.listExpenses,
);
expensesRouter.post(
  '/',
  requireGymPermission('expenses:write'),
  validate({ body: recordExpenseBodySchema }),
  controller.recordExpense,
);
expensesRouter.get(
  '/:expenseId',
  requireGymPermission('expenses:read'),
  validate({ params: expenseParamsSchema }),
  controller.getExpense,
);
expensesRouter.post(
  '/:expenseId/void',
  requireGymPermission('expenses:manage'),
  validate({ params: expenseParamsSchema, body: voidExpenseBodySchema }),
  controller.voidExpense,
);
