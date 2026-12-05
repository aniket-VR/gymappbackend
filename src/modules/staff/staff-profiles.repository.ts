import type { TenantDb } from '../../config/tenancy.js';
import type { Prisma, StaffProfile } from '../../generated/prisma/client.js';

// Tenant table: requires a TenantDb, and still filters by gymId explicitly.

export function findStaffProfile(
  db: TenantDb,
  gymId: string,
  staffId: string,
): Promise<StaffProfile | null> {
  return db.staffProfile.findUnique({ where: { gymId_staffId: { gymId, staffId } } });
}

export function findStaffProfileByEmployeeCode(db: TenantDb, gymId: string, employeeCode: string) {
  return db.staffProfile.findUnique({ where: { gymId_employeeCode: { gymId, employeeCode } } });
}

export function upsertStaffProfile(
  db: TenantDb,
  gymId: string,
  staffId: string,
  data: Omit<Prisma.StaffProfileUncheckedCreateInput, 'gymId' | 'staffId'>,
): Promise<StaffProfile> {
  return db.staffProfile.upsert({
    where: { gymId_staffId: { gymId, staffId } },
    create: { ...data, gymId, staffId },
    update: data,
  });
}
