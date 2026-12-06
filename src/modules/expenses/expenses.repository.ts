import type { TenantDb } from '../../config/tenancy.js';
import type { Prisma } from '../../generated/prisma/client.js';

// Tenant table: require a TenantDb, and still filter by gymId explicitly.

export const expenseInclude = {
  branch: { select: { name: true } },
  category: { select: { name: true } },
  staff: { select: { role: true, user: { select: { fullName: true } } } },
  recordedBy: { select: { fullName: true } },
} satisfies Prisma.ExpenseInclude;

export type ExpenseWithDetails = Prisma.ExpenseGetPayload<{ include: typeof expenseInclude }>;

export function findExpense(db: TenantDb, gymId: string, expenseId: string) {
  return db.expense.findUnique({
    where: { gymId_id: { gymId, id: expenseId } },
    include: expenseInclude,
  });
}

export function createExpense(
  db: TenantDb,
  data: Omit<Prisma.ExpenseUncheckedCreateInput, 'id' | 'voidedAt' | 'voidedById' | 'voidReason'>,
) {
  return db.expense.create({ data, include: expenseInclude });
}

export type ExpenseWhere = Prisma.ExpenseWhereInput & { gymId: string };

export async function listExpenses(
  db: TenantDb,
  where: ExpenseWhere,
  page: { skip: number; take: number },
): Promise<{ items: ExpenseWithDetails[]; total: number }> {
  // One after another: they share the transaction's connection.
  const items = await db.expense.findMany({
    where,
    include: expenseInclude,
    orderBy: [{ paidAt: 'desc' }, { id: 'desc' }],
    ...page,
  });
  const total = await db.expense.count({ where });
  return { items, total };
}

/** Live (not voided) totals for the same filters. */
export async function sumLive(
  db: TenantDb,
  where: ExpenseWhere,
): Promise<{ amountPaise: number; gstPaise: number }> {
  const sums = await db.expense.aggregate({
    where: { ...where, voidedAt: null },
    _sum: { amountPaise: true, gstPaise: true },
  });
  return { amountPaise: sums._sum.amountPaise ?? 0, gstPaise: sums._sum.gstPaise ?? 0 };
}

export async function markVoided(
  db: TenantDb,
  gymId: string,
  expenseId: string,
  data: { voidedById: string; voidReason: string },
): Promise<boolean> {
  const { count } = await db.expense.updateMany({
    where: { gymId, id: expenseId, voidedAt: null },
    data: { ...data, voidedAt: new Date() },
  });
  return count === 1;
}
