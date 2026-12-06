import type { TenantDb } from '../../config/tenancy.js';
import type { PlanStatus, Prisma } from '../../generated/prisma/client.js';

// Tenant table: requires a TenantDb, and still filters by gymId explicitly.

export function findPtPackage(db: TenantDb, gymId: string, packageId: string) {
  return db.ptPackage.findUnique({ where: { gymId_id: { gymId, id: packageId } } });
}

export function findPtPackageByName(db: TenantDb, gymId: string, name: string) {
  return db.ptPackage.findFirst({
    where: { gymId, name: { equals: name, mode: 'insensitive' } },
    select: { id: true },
  });
}

export async function listPtPackages(
  db: TenantDb,
  gymId: string,
  filter: { status: PlanStatus; skip: number; take: number },
) {
  const where = { gymId, status: filter.status };
  // One after the other: a transaction's connection runs one query at a time.
  const items = await db.ptPackage.findMany({
    where,
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }, { id: 'asc' }],
    skip: filter.skip,
    take: filter.take,
  });
  const total = await db.ptPackage.count({ where });
  return { items, total };
}

/** Counts active packages after locking the gym row, so the limit cannot be raced. */
export async function countActivePtPackagesLocked(db: TenantDb, gymId: string): Promise<number> {
  await db.$queryRaw`SELECT id FROM gyms WHERE id = ${gymId}::uuid FOR UPDATE`;
  return db.ptPackage.count({ where: { gymId, status: 'ACTIVE' } });
}

export function createPtPackage(db: TenantDb, data: Prisma.PtPackageUncheckedCreateInput) {
  return db.ptPackage.create({ data });
}

export function updatePtPackage(
  db: TenantDb,
  gymId: string,
  packageId: string,
  data: Prisma.PtPackageUpdateInput,
) {
  return db.ptPackage.update({ where: { gymId_id: { gymId, id: packageId } }, data });
}
