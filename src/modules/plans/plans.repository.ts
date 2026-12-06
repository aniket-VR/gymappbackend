import type { TenantDb } from '../../config/tenancy.js';
import type { PlanStatus, Prisma } from '../../generated/prisma/client.js';

// Tenant tables: require a TenantDb, and still filter by gymId explicitly.

const planWithBranches = {
  branches: { select: { branchId: true }, orderBy: { createdAt: 'asc' } },
} satisfies Prisma.MembershipPlanInclude;

export type PlanWithBranches = Prisma.MembershipPlanGetPayload<{
  include: typeof planWithBranches;
}>;

/** Plans valid at one of `branchIds`: gym-wide plans, or plans listing one of them. */
const validAtAnyOf = (branchIds: string[]): Prisma.MembershipPlanWhereInput => ({
  OR: [{ branches: { none: {} } }, { branches: { some: { branchId: { in: branchIds } } } }],
});

export function findPlan(db: TenantDb, gymId: string, planId: string) {
  return db.membershipPlan.findUnique({
    where: { gymId_id: { gymId, id: planId } },
    include: planWithBranches,
  });
}

export function findPlanByName(db: TenantDb, gymId: string, name: string) {
  return db.membershipPlan.findFirst({
    where: { gymId, name: { equals: name, mode: 'insensitive' } },
    select: { id: true },
  });
}

export async function listPlans(
  db: TenantDb,
  gymId: string,
  filter: {
    status: PlanStatus;
    branchId?: string;
    /** Branch-restricted viewers: only plans valid at one of their branches. */
    visibleBranchIds: string[] | null;
    skip: number;
    take: number;
  },
): Promise<{ items: PlanWithBranches[]; total: number }> {
  const conditions: Prisma.MembershipPlanWhereInput[] = [];
  if (filter.branchId) conditions.push(validAtAnyOf([filter.branchId]));
  if (filter.visibleBranchIds) conditions.push(validAtAnyOf(filter.visibleBranchIds));
  const where: Prisma.MembershipPlanWhereInput = {
    gymId,
    status: filter.status,
    AND: conditions,
  };
  // One after the other: a transaction's connection runs one query at a time.
  const items = await db.membershipPlan.findMany({
    where,
    include: planWithBranches,
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }, { id: 'asc' }],
    skip: filter.skip,
    take: filter.take,
  });
  const total = await db.membershipPlan.count({ where });
  return { items, total };
}

export function countActivePlans(db: TenantDb, gymId: string): Promise<number> {
  return db.membershipPlan.count({ where: { gymId, status: 'ACTIVE' } });
}

/** Serializes plan creation/restoration per gym so the active-plan limit cannot be raced. */
export async function lockGymForPlanChange(db: TenantDb, gymId: string): Promise<void> {
  await db.$queryRaw`SELECT id FROM gyms WHERE id = ${gymId}::uuid FOR UPDATE`;
}

export function createPlan(
  db: TenantDb,
  data: Omit<Prisma.MembershipPlanUncheckedCreateInput, 'id' | 'branches'>,
) {
  return db.membershipPlan.create({ data, select: { id: true } });
}

export function updatePlan(
  db: TenantDb,
  gymId: string,
  planId: string,
  data: Prisma.MembershipPlanUpdateInput,
) {
  return db.membershipPlan.update({ where: { gymId_id: { gymId, id: planId } }, data });
}

/** Replaces the plan's branch list; null (or empty) makes it valid at every branch. */
export async function setPlanBranches(
  db: TenantDb,
  gymId: string,
  planId: string,
  branchIds: string[] | null,
): Promise<void> {
  await db.membershipPlanBranch.deleteMany({ where: { gymId, planId } });
  if (branchIds && branchIds.length > 0) {
    await db.membershipPlanBranch.createMany({
      data: branchIds.map((branchId) => ({ gymId, planId, branchId })),
    });
  }
}
