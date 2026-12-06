import type { Request, RequestHandler } from 'express';
import { getTenant } from '../../middlewares/requireGymPermission.js';
import * as categories from './expense-categories.service.js';
import type {
  CreateCategoryBody,
  ListCategoriesQuery,
  UpdateCategoryBody,
} from './expense-categories.validation.js';
import * as service from './expenses.service.js';
import type {
  ListExpensesQuery,
  RecordExpenseBody,
  VoidExpenseBody,
} from './expenses.validation.js';

// Path ids have been validated as UUIDs by the routes' params schemas.
const param = (req: Request, name: string) => req.params[name] as string;

export const listCategories: RequestHandler = async (req, res) => {
  const query = req.query as unknown as ListCategoriesQuery;
  const data = await categories.listCategories(getTenant(req), query);
  res.json({ data });
};

export const createCategory: RequestHandler = async (req, res) => {
  const data = await categories.createCategory(getTenant(req), req.body as CreateCategoryBody);
  res.status(201).json({ data });
};

export const updateCategory: RequestHandler = async (req, res) => {
  const data = await categories.updateCategory(
    getTenant(req),
    param(req, 'categoryId'),
    req.body as UpdateCategoryBody,
  );
  res.json({ data });
};

export const recordExpense: RequestHandler = async (req, res) => {
  const data = await service.recordExpense(getTenant(req), req.body as RecordExpenseBody);
  res.status(201).json({ data });
};

export const listExpenses: RequestHandler = async (req, res) => {
  res.json(await service.listExpenses(getTenant(req), req.query as unknown as ListExpensesQuery));
};

export const getExpense: RequestHandler = async (req, res) => {
  res.json({ data: await service.getExpense(getTenant(req), param(req, 'expenseId')) });
};

export const voidExpense: RequestHandler = async (req, res) => {
  const data = await service.voidExpense(
    getTenant(req),
    param(req, 'expenseId'),
    req.body as VoidExpenseBody,
  );
  res.json({ data });
};
