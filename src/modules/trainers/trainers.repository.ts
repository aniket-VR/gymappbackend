import type { TenantDb } from '../../config/tenancy.js';
import type { Prisma, TrainerSpecialization } from '../../generated/prisma/client.js';

// Tenant tables: require a TenantDb, and still filter by gymId explicitly.

const trainerWithDetails = {
  staff: {
    select: {
      userId: true,
      role: true,
      status: true,
      user: { select: { fullName: true, email: true, phone: true } },
    },
  },
  branches: { select: { branchId: true }, orderBy: { createdAt: 'asc' } },
} satisfies Prisma.TrainerProfileInclude;

export type TrainerWithDetails = Prisma.TrainerProfileGetPayload<{
  include: typeof trainerWithDetails;
}>;

export function findTrainerProfile(db: TenantDb, gymId: string, staffId: string) {
  return db.trainerProfile.findUnique({
    where: { gymId_staffId: { gymId, staffId } },
    include: trainerWithDetails,
  });
}

export async function listTrainers(
  db: TenantDb,
  gymId: string,
  filter: {
    specialization?: TrainerSpecialization;
    branchId?: string;
    /** Only trainers working at one of these branches (branch-restricted viewers). */
    visibleBranchIds: string[] | null;
    skip: number;
    take: number;
  },
): Promise<{ items: TrainerWithDetails[]; total: number }> {
  const branchConditions: Prisma.TrainerProfileWhereInput[] = [];
  if (filter.branchId) branchConditions.push({ branches: { some: { branchId: filter.branchId } } });
  if (filter.visibleBranchIds) {
    branchConditions.push({ branches: { some: { branchId: { in: filter.visibleBranchIds } } } });
  }
  const where: Prisma.TrainerProfileWhereInput = {
    gymId,
    staff: { status: 'ACTIVE' },
    ...(filter.specialization ? { specializations: { has: filter.specialization } } : {}),
    AND: branchConditions,
  };
  // One after the other: a transaction's connection runs one query at a time.
  const items = await db.trainerProfile.findMany({
    where,
    include: trainerWithDetails,
    orderBy: [{ staff: { user: { fullName: 'asc' } } }, { staffId: 'asc' }],
    skip: filter.skip,
    take: filter.take,
  });
  const total = await db.trainerProfile.count({ where });
  return { items, total };
}

export function createTrainerProfile(
  db: TenantDb,
  data: Omit<Prisma.TrainerProfileUncheckedCreateInput, 'branches'>,
) {
  return db.trainerProfile.create({ data });
}

export function updateTrainerProfile(
  db: TenantDb,
  gymId: string,
  staffId: string,
  data: Prisma.TrainerProfileUpdateInput,
) {
  return db.trainerProfile.update({ where: { gymId_staffId: { gymId, staffId } }, data });
}

export async function setTrainerBranches(
  db: TenantDb,
  gymId: string,
  staffId: string,
  branchIds: string[],
): Promise<void> {
  await db.trainerBranch.deleteMany({ where: { gymId, staffId } });
  if (branchIds.length > 0) {
    await db.trainerBranch.createMany({
      data: branchIds.map((branchId) => ({ gymId, staffId, branchId })),
    });
  }
}

/** Drops trainer branches outside `allowed` (after a staff member's access is narrowed). */
export async function trimTrainerBranchesTo(
  db: TenantDb,
  gymId: string,
  staffId: string,
  allowed: string[],
): Promise<void> {
  await db.trainerBranch.deleteMany({ where: { gymId, staffId, branchId: { notIn: allowed } } });
}

export async function deleteTrainerProfile(
  db: TenantDb,
  gymId: string,
  staffId: string,
): Promise<void> {
  await db.trainerProfile.deleteMany({ where: { gymId, staffId } });
}
