import { type TenantDb, withTenant } from '../../config/tenancy.js';
import type { TenantContext } from '../../middlewares/requireGymPermission.js';
import { BadRequestError, ConflictError, ForbiddenError } from '../../utils/errors.js';
import { hasPermission } from '../roles/roles.permissions.js';
import {
  accessBranchesOf,
  assertBranchScope,
  assertCanManageRole,
  isWithinBranchScope,
  staffNotFound,
} from './staff.guards.js';
import * as profilesRepository from './staff-profiles.repository.js';
import {
  fromCalendarDate,
  type StaffProfileData,
  toCalendarDate,
  toStaffProfileData,
} from './staff-profiles.types.js';
import type { UpdateStaffProfileBody } from './staff-profiles.validation.js';
import { findStaffById } from './staff.repository.js';

/**
 * Loads the target and applies the visibility rule for personal data: you may see your own
 * profile; seeing anyone else's needs staff:hr, and branch-restricted callers only see staff
 * inside their branches (others look like they do not exist).
 */
async function loadVisibleTarget(db: TenantDb, tenant: TenantContext, staffId: string) {
  const target = await findStaffById(db, tenant.gymId, staffId);
  if (!target) throw staffNotFound();
  const isSelf = target.userId === tenant.userId;
  if (!isSelf) {
    if (!hasPermission(tenant.role, 'staff:hr')) {
      throw new ForbiddenError('Your role cannot view employment details', 'INSUFFICIENT_ROLE');
    }
    if (!isWithinBranchScope(tenant, accessBranchesOf(target))) throw staffNotFound();
  }
  return { target, isSelf };
}

export async function getStaffProfile(
  tenant: TenantContext,
  staffId: string,
): Promise<StaffProfileData> {
  return withTenant(tenant, async (db) => {
    await loadVisibleTarget(db, tenant, staffId);
    const profile = await profilesRepository.findStaffProfile(db, tenant.gymId, staffId);
    return toStaffProfileData(staffId, profile);
  });
}

/** Partial update; creates the profile on first save. Requires staff:hr (route-level). */
export async function updateStaffProfile(
  tenant: TenantContext,
  staffId: string,
  input: UpdateStaffProfileBody,
): Promise<StaffProfileData> {
  return withTenant(tenant, async (db) => {
    const { target, isSelf } = await loadVisibleTarget(db, tenant, staffId);
    if (!isSelf) {
      // Same seniority rule as role changes: a manager cannot edit an owner's records.
      assertCanManageRole(tenant, target.role);
      assertBranchScope(tenant, accessBranchesOf(target));
    }

    const current = await profilesRepository.findStaffProfile(db, tenant.gymId, staffId);

    // Validate the dates as they will be after the update, not just the fields sent.
    const joinedOn =
      input.joinedOn !== undefined ? input.joinedOn : toCalendarDate(current?.joinedOn ?? null);
    const leftOn =
      input.leftOn !== undefined ? input.leftOn : toCalendarDate(current?.leftOn ?? null);
    if (joinedOn && leftOn && leftOn < joinedOn) {
      throw new BadRequestError('leftOn cannot be before joinedOn', 'INVALID_DATES');
    }

    if (input.employeeCode) {
      const holder = await profilesRepository.findStaffProfileByEmployeeCode(
        db,
        tenant.gymId,
        input.employeeCode,
      );
      if (holder && holder.staffId !== staffId) {
        throw new ConflictError(
          'Another staff member has this employee code',
          'EMPLOYEE_CODE_TAKEN',
        );
      }
    }

    const toDate = (value: string | null) => (value ? fromCalendarDate(value) : null);
    const profile = await profilesRepository.upsertStaffProfile(db, tenant.gymId, staffId, {
      jobTitle: input.jobTitle,
      employeeCode: input.employeeCode,
      emergencyContactName: input.emergencyContactName,
      emergencyContactPhone: input.emergencyContactPhone,
      notes: input.notes,
      // undefined leaves a field unchanged; null clears it.
      joinedOn: input.joinedOn === undefined ? undefined : toDate(input.joinedOn),
      leftOn: input.leftOn === undefined ? undefined : toDate(input.leftOn),
    });
    return toStaffProfileData(staffId, profile);
  });
}
