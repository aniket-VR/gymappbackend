import type { OpenAPIRegistry, RouteConfig } from '@asteasolutions/zod-to-openapi';
import { bearerAuth, errorResponses } from '../../utils/openapi.js';
import { z } from '../../utils/zod.js';
import {
  commissionResponseSchema,
  myPayResponseSchema,
  payrollResponseSchema,
  staffPayResponseSchema,
} from '../payroll/payroll.types.js';
import {
  monthQuerySchema,
  payoutBodySchema,
  staffPayParamsSchema,
  updatePayBodySchema,
} from '../payroll/payroll.validation.js';
import { categoryListResponseSchema, categoryResponseSchema } from './expense-categories.types.js';
import {
  categoryParamsSchema,
  createCategoryBodySchema,
  listCategoriesQuerySchema,
  MAX_ACTIVE_EXPENSE_CATEGORIES,
  updateCategoryBodySchema,
} from './expense-categories.validation.js';
import { EXPENSE_BACKDATE_DAYS } from './expenses.rules.js';
import { expenseListResponseSchema, expenseResponseSchema } from './expenses.types.js';
import {
  expenseParamsSchema,
  listExpensesQuerySchema,
  MAX_EXPENSE_RANGE_DAYS,
  recordExpenseBodySchema,
  voidExpenseBodySchema,
} from './expenses.validation.js';

const json = <T>(schema: T) => ({ content: { 'application/json': { schema } } });
const gymParams = z.object({ gymId: z.uuid() });
const gym = '/api/v1/gyms/{gymId}';

const PAYOUT =
  'Recorded as an expense (kind SALARY / PT_COMMISSION) in the matching system category, at ' +
  '`branchId`, for `month` (not a future one). Never to yourself unless you are an owner ' +
  '(`403 SELF_PAYOUT_NOT_ALLOWED`); managers only pay staff ranking below them ' +
  `(\`403 ROLE_NOT_MANAGEABLE\`) within their branches. \`paidAt\` up to ${EXPENSE_BACKDATE_DAYS} ` +
  'days back. Paying more than is due is allowed (advances, bonuses) and shows as OVERPAID.';

export function registerExpensesDocs(registry: OpenAPIRegistry): void {
  const expenses: RouteConfig[] = [
    {
      method: 'get',
      path: `${gym}/expense-categories`,
      summary: 'List expense categories · permission expenses:read',
      description:
        'New gyms start with defaults (Rent, Electricity, ..., Salaries, Trainer commission). ' +
        'The two system categories hold payouts only.',
      request: { params: gymParams, query: listCategoriesQuerySchema },
      responses: {
        200: { description: 'Categories.', ...json(categoryListResponseSchema) },
        ...errorResponses(400, 401, 403, 404),
      },
    },
    {
      method: 'post',
      path: `${gym}/expense-categories`,
      summary: 'Add an expense category · permission expenses:manage',
      description:
        `At most ${MAX_ACTIVE_EXPENSE_CATEGORIES} active (\`403 EXPENSE_CATEGORY_LIMIT_REACHED\`). ` +
        'Names are unique, ignoring case (`409 EXPENSE_CATEGORY_NAME_TAKEN`). Branch-restricted ' +
        'callers get `403 BRANCH_RESTRICTED`.',
      request: { params: gymParams, body: json(createCategoryBodySchema) },
      responses: {
        201: { description: 'Created.', ...json(categoryResponseSchema) },
        ...errorResponses(400, 401, 403, 404, 409),
      },
    },
    {
      method: 'patch',
      path: `${gym}/expense-categories/{categoryId}`,
      summary: 'Rename, reorder or archive a category · permission expenses:manage',
      description: 'System categories cannot be archived (`409 SYSTEM_CATEGORY`).',
      request: { params: categoryParamsSchema, body: json(updateCategoryBodySchema) },
      responses: {
        200: { description: 'Updated.', ...json(categoryResponseSchema) },
        ...errorResponses(400, 401, 403, 404, 409),
      },
    },
    {
      method: 'post',
      path: `${gym}/expenses`,
      summary: 'Record an expense · permission expenses:write',
      description:
        'In an active, non-system category (`400 INVALID_CATEGORY`, `400 SYSTEM_CATEGORY`, ' +
        '`409 CATEGORY_ARCHIVED`) at one of your branches. Without expenses:manage (front desk) ' +
        "the amount may not exceed the gym's `pettyCashLimitPaise` (`403 PETTY_CASH_LIMIT`, " +
        `\`details[0].limitPaise\`). \`paidAt\` up to ${EXPENSE_BACKDATE_DAYS} days back.`,
      request: { params: gymParams, body: json(recordExpenseBodySchema) },
      responses: {
        201: { description: 'Recorded.', ...json(expenseResponseSchema) },
        ...errorResponses(400, 401, 403, 404, 409),
      },
    },
    {
      method: 'get',
      path: `${gym}/expenses`,
      summary: 'List expenses · permission expenses:read',
      description:
        "Newest first, at the caller's branches, with live totals for the filters. Front desk " +
        'sees only expenses they recorded; managers also see payouts to staff ranking below them; ' +
        `owners see everything. Dates are spend dates, at most ${MAX_EXPENSE_RANGE_DAYS} days.`,
      request: { params: gymParams, query: listExpensesQuerySchema },
      responses: {
        200: { description: 'Expenses page.', ...json(expenseListResponseSchema) },
        ...errorResponses(400, 401, 403, 404),
      },
    },
    {
      method: 'get',
      path: `${gym}/expenses/{expenseId}`,
      summary: 'Get an expense · permission expenses:read',
      description: 'Same visibility as the list; anything else is `404 EXPENSE_NOT_FOUND`.',
      request: { params: expenseParamsSchema },
      responses: {
        200: { description: 'Expense.', ...json(expenseResponseSchema) },
        ...errorResponses(400, 401, 403, 404),
      },
    },
    {
      method: 'post',
      path: `${gym}/expenses/{expenseId}/void`,
      summary: 'Void an expense or payout entered by mistake · permission expenses:manage',
      description:
        'It stays listed (status VOIDED) and leaves the totals. `409 EXPENSE_ALREADY_VOIDED`.',
      request: { params: expenseParamsSchema, body: json(voidExpenseBodySchema) },
      responses: {
        200: { description: 'Voided.', ...json(expenseResponseSchema) },
        ...errorResponses(400, 401, 403, 404, 409),
      },
    },
  ];

  const payroll: RouteConfig[] = [
    {
      method: 'get',
      path: `${gym}/staff/{staffId}/pay`,
      summary: "A staff member's salary and PT rate · your own, or permission payroll:manage",
      description:
        'Managers see staff ranking below them within their branches (`403 ROLE_NOT_MANAGEABLE`).',
      request: { params: staffPayParamsSchema },
      responses: {
        200: { description: 'Pay settings.', ...json(staffPayResponseSchema) },
        ...errorResponses(400, 401, 403, 404),
      },
    },
    {
      method: 'put',
      path: `${gym}/staff/{staffId}/pay`,
      summary: 'Set salary and PT commission rate · permission payroll:manage',
      description:
        'Both fields, null for none. Not your own unless you are an owner ' +
        '(`403 SELF_PAY_NOT_ALLOWED`); same rank and branch rules as staff management; ' +
        '`409 STAFF_NOT_ACTIVE`. A new PT rate applies to sessions logged from now on.',
      request: { params: staffPayParamsSchema, body: json(updatePayBodySchema) },
      responses: {
        200: { description: 'Updated.', ...json(staffPayResponseSchema) },
        ...errorResponses(400, 401, 403, 404, 409),
      },
    },
    {
      method: 'get',
      path: `${gym}/payroll`,
      summary: 'Salaries for a month: paid and unpaid · permission payroll:manage',
      description:
        'Everyone you may pay who was employed during the month (from joinedOn, or when added, ' +
        'to leftOn or revocation) or was paid for it. The full monthly salary is due for any ' +
        'part of a month: there is no proration.',
      request: { params: gymParams, query: monthQuerySchema },
      responses: {
        200: { description: 'Payroll.', ...json(payrollResponseSchema) },
        ...errorResponses(400, 401, 403, 404),
      },
    },
    {
      method: 'post',
      path: `${gym}/payroll/salary-payouts`,
      summary: 'Record a salary payout · permission payroll:manage',
      description: PAYOUT,
      request: { params: gymParams, body: json(payoutBodySchema) },
      responses: {
        201: { description: 'Recorded.', ...json(expenseResponseSchema) },
        ...errorResponses(400, 401, 403, 404),
      },
    },
    {
      method: 'post',
      path: `${gym}/payroll/commission-payouts`,
      summary: 'Record a PT commission payout · permission payroll:manage',
      description: PAYOUT,
      request: { params: gymParams, body: json(payoutBodySchema) },
      responses: {
        201: { description: 'Recorded.', ...json(expenseResponseSchema) },
        ...errorResponses(400, 401, 403, 404),
      },
    },
    {
      method: 'get',
      path: `${gym}/pt-commission`,
      summary: 'PT commission statement for a month · permission payroll:manage',
      description:
        'Per trainer: sessions delivered in the month (not voided), commission earned at the ' +
        'rate in force when each was logged, and payouts for the month.',
      request: { params: gymParams, query: monthQuerySchema },
      responses: {
        200: { description: 'Statement.', ...json(commissionResponseSchema) },
        ...errorResponses(400, 401, 403, 404),
      },
    },
    {
      method: 'get',
      path: `${gym}/my-pay`,
      summary: 'My salary and commission for a month · any staff',
      request: { params: gymParams, query: monthQuerySchema },
      responses: {
        200: { description: 'My pay.', ...json(myPayResponseSchema) },
        ...errorResponses(400, 401, 403, 404),
      },
    },
  ];

  const tagged: [RouteConfig[], string][] = [
    [expenses, 'Expenses'],
    [payroll, 'Payroll'],
  ];
  for (const [routes, tag] of tagged) {
    for (const route of routes) {
      registry.registerPath({ ...route, tags: [tag], security: bearerAuth });
    }
  }
}
