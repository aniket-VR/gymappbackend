import type { TenantDb } from '../../config/tenancy.js';
import type { ExpenseKind } from '../../generated/prisma/client.js';

// Tenant tables: require a TenantDb, and still filter by gymId explicitly.

const payStaffInclude = {
  user: { select: { fullName: true } },
  branchAccess: { select: { branchId: true } },
  staffProfile: {
    select: {
      monthlySalaryPaise: true,
      ptSessionRatePaise: true,
      joinedOn: true,
      leftOn: true,
      updatedAt: true,
    },
  },
} as const;

/** Every staff row of the gym (any status) with pay settings, for payroll views. */
export function listStaffWithPay(db: TenantDb, gymId: string) {
  return db.gymStaff.findMany({
    where: { gymId },
    include: payStaffInclude,
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
}

export function findStaffWithPay(db: TenantDb, gymId: string, staffId: string) {
  return db.gymStaff.findUnique({
    where: { gymId_id: { gymId, id: staffId } },
    include: payStaffInclude,
  });
}

export type StaffWithPay = NonNullable<Awaited<ReturnType<typeof findStaffWithPay>>>;

export function setPay(
  db: TenantDb,
  gymId: string,
  staffId: string,
  pay: { monthlySalaryPaise: number | null; ptSessionRatePaise: number | null },
) {
  return db.staffProfile.upsert({
    where: { gymId_staffId: { gymId, staffId } },
    create: { gymId, staffId, ...pay },
    update: pay,
  });
}

/** Live payouts of one kind for a pay period, by staff member. */
export async function payoutsByStaff(
  db: TenantDb,
  gymId: string,
  kind: Exclude<ExpenseKind, 'GENERAL'>,
  payPeriod: Date,
  staffId?: string,
): Promise<Map<string, number>> {
  const groups = await db.expense.groupBy({
    by: ['staffId'],
    where: { gymId, kind, payPeriod, voidedAt: null, ...(staffId ? { staffId } : {}) },
    _sum: { amountPaise: true },
  });
  return new Map(groups.flatMap((g) => (g.staffId ? [[g.staffId, g._sum.amountPaise ?? 0]] : [])));
}

/** Live PT sessions delivered in a date range, by trainer: count and commission earned. */
export async function sessionsByTrainer(
  db: TenantDb,
  gymId: string,
  range: { from: Date; to: Date },
  trainerStaffId?: string,
): Promise<Map<string, { sessions: number; earnedPaise: number }>> {
  const groups = await db.ptSession.groupBy({
    by: ['trainerStaffId'],
    where: {
      gymId,
      voidedAt: null,
      sessionDate: { gte: range.from, lte: range.to },
      ...(trainerStaffId ? { trainerStaffId } : {}),
    },
    _count: { _all: true },
    _sum: { commissionPaise: true },
  });
  return new Map(
    groups.map((g) => [
      g.trainerStaffId,
      { sessions: g._count._all, earnedPaise: g._sum.commissionPaise ?? 0 },
    ]),
  );
}
