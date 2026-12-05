import type { TenantDb } from '../../config/tenancy.js';
import type { GymBranch, Prisma } from '../../generated/prisma/client.js';

// Tenant table: requires a TenantDb, and still filters by gymId explicitly.

export function listBranches(
  db: TenantDb,
  gymId: string,
  filter: { onlyIds: string[] | null; includeInactive: boolean },
): Promise<GymBranch[]> {
  return db.gymBranch.findMany({
    where: {
      gymId,
      ...(filter.onlyIds ? { id: { in: filter.onlyIds } } : {}),
      ...(filter.includeInactive ? {} : { isActive: true }),
    },
    orderBy: { createdAt: 'asc' },
  });
}

export function findBranch(db: TenantDb, gymId: string, branchId: string) {
  return db.gymBranch.findFirst({ where: { id: branchId, gymId } });
}

export function findBranchByName(db: TenantDb, gymId: string, name: string) {
  return db.gymBranch.findFirst({ where: { gymId, name: { equals: name, mode: 'insensitive' } } });
}

/** Ids from `branchIds` that belong to the gym. */
export async function existingBranchIds(
  db: TenantDb,
  gymId: string,
  branchIds: string[],
): Promise<string[]> {
  const rows = await db.gymBranch.findMany({
    where: { gymId, id: { in: branchIds } },
    select: { id: true },
  });
  return rows.map((row) => row.id);
}

export function createBranch(
  db: TenantDb,
  data: Omit<Prisma.GymBranchUncheckedCreateInput, 'id'>,
): Promise<GymBranch> {
  return db.gymBranch.create({ data });
}

export async function updateBranch(
  db: TenantDb,
  gymId: string,
  branchId: string,
  data: Prisma.GymBranchUpdateInput,
): Promise<GymBranch> {
  // Scoped by gymId as well as id: update() only accepts unique fields, so use the composite key.
  return db.gymBranch.update({ where: { gymId_id: { gymId, id: branchId } }, data });
}
