import type { TenantDb } from '../../config/tenancy.js';
import type { GymRole, GymStaffStatus, Prisma } from '../../generated/prisma/client.js';

// Every function takes a TenantDb: these tables are under Row-Level Security. Queries still
// filter by gymId explicitly, so isolation never rests on the database policies alone.

const staffWithDetails = {
  user: { select: { id: true, email: true, fullName: true, phone: true } },
  branchAccess: { select: { branchId: true } },
} satisfies Prisma.GymStaffInclude;

export type StaffWithDetails = Prisma.GymStaffGetPayload<{ include: typeof staffWithDetails }>;

/** The caller's staff row in a gym, with the gym's status and branch restrictions. */
export function findStaffAccess(db: TenantDb, gymId: string, userId: string) {
  return db.gymStaff.findUnique({
    where: { gymId_userId: { gymId, userId } },
    include: { gym: { select: { status: true } }, branchAccess: { select: { branchId: true } } },
  });
}

/** All of a user's active staff rows across gyms (needs withUserContext). */
export function listStaffRolesForUser(db: TenantDb, userId: string) {
  return db.gymStaff.findMany({
    where: { userId, status: 'ACTIVE' },
    include: { gym: true, branchAccess: { select: { branchId: true } } },
    orderBy: { createdAt: 'asc' },
  });
}

export async function listStaff(
  db: TenantDb,
  gymId: string,
  filter: { status?: GymStaffStatus; skip: number; take: number },
): Promise<{ items: StaffWithDetails[]; total: number }> {
  const where: Prisma.GymStaffWhereInput = {
    gymId,
    ...(filter.status ? { status: filter.status } : {}),
  };
  // One after the other: a transaction's connection runs one query at a time.
  const items = await db.gymStaff.findMany({
    where,
    include: staffWithDetails,
    orderBy: [{ status: 'asc' }, { createdAt: 'asc' }],
    skip: filter.skip,
    take: filter.take,
  });
  const total = await db.gymStaff.count({ where });
  return { items, total };
}

export function findStaffById(db: TenantDb, gymId: string, staffId: string) {
  return db.gymStaff.findFirst({ where: { id: staffId, gymId }, include: staffWithDetails });
}

export function findStaffByUser(db: TenantDb, gymId: string, userId: string) {
  return db.gymStaff.findUnique({ where: { gymId_userId: { gymId, userId } } });
}

export function createStaff(
  db: TenantDb,
  data: { gymId: string; userId: string; role: GymRole; addedById: string | null },
) {
  return db.gymStaff.create({ data });
}

export function updateStaff(
  db: TenantDb,
  gymId: string,
  staffId: string,
  data: Prisma.GymStaffUncheckedUpdateManyInput,
) {
  return db.gymStaff.updateMany({ where: { id: staffId, gymId }, data });
}

/** Replaces a staff member's branch restriction. null removes it (access to every branch). */
export async function setBranchAccess(
  db: TenantDb,
  gymId: string,
  staffId: string,
  branchIds: string[] | null,
): Promise<void> {
  await db.gymStaffBranch.deleteMany({ where: { gymId, staffId } });
  if (branchIds && branchIds.length > 0) {
    await db.gymStaffBranch.createMany({
      data: branchIds.map((branchId) => ({ gymId, staffId, branchId })),
    });
  }
}

export function countActiveOwners(db: TenantDb, gymId: string): Promise<number> {
  return db.gymStaff.count({ where: { gymId, role: 'OWNER', status: 'ACTIVE' } });
}

/**
 * Locks the gym row until the transaction ends, serialising staff changes in one gym. Without
 * it, two owners demoting each other at the same moment could both pass the "another owner
 * remains" check and leave the gym with none.
 */
export async function lockGymForStaffChange(db: TenantDb, gymId: string): Promise<void> {
  await db.$queryRaw`SELECT id FROM gyms WHERE id = ${gymId}::uuid FOR UPDATE`;
}
