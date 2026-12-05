import type { TenantDb } from '../../config/tenancy.js';
import type { GymRole } from '../../generated/prisma/client.js';
import type { TenantContext } from '../../middlewares/requireGymPermission.js';
import { BadRequestError, ForbiddenError, NotFoundError } from '../../utils/errors.js';
import { existingBranchIds } from '../gyms/branches.repository.js';
import { canManageRole } from '../roles/roles.permissions.js';

// Authorization rules about one staff member acting on another. Shared by the staff, staff
// profile and trainer modules so the same rank and branch rules apply everywhere.

export const staffNotFound = () => new NotFoundError('Staff member not found', 'STAFF_NOT_FOUND');

/** A staff row's branch restriction: null means every branch. */
export function accessBranchesOf(staff: { branchAccess: { branchId: string }[] }): string[] | null {
  return staff.branchAccess.length > 0 ? staff.branchAccess.map((b) => b.branchId) : null;
}

export function assertCanManageRole(tenant: TenantContext, role: GymRole): void {
  if (!canManageRole(tenant.role, role)) {
    throw new ForbiddenError(
      `A ${tenant.role} cannot manage or grant the ${role} role`,
      'ROLE_NOT_MANAGEABLE',
    );
  }
}

/**
 * Branch-restricted staff may only act on staff confined to their own branches, and may only
 * grant access to those branches (never "all branches").
 */
export function assertBranchScope(tenant: TenantContext, branchIds: string[] | null): void {
  if (tenant.branchIds === null) return;
  const allowed = tenant.branchIds;
  if (branchIds === null || !branchIds.every((id) => allowed.includes(id))) {
    throw new ForbiddenError(
      'You can only manage staff within your own branches',
      'BRANCH_RESTRICTED',
    );
  }
}

/** Whether a branch-restricted caller can see this staff member at all. */
export function isWithinBranchScope(tenant: TenantContext, branchIds: string[] | null): boolean {
  if (tenant.branchIds === null) return true;
  const allowed = tenant.branchIds;
  return branchIds !== null && branchIds.every((id) => allowed.includes(id));
}

export async function assertBranchesExist(
  db: TenantDb,
  gymId: string,
  branchIds: string[] | null,
): Promise<void> {
  if (!branchIds) return;
  const found = await existingBranchIds(db, gymId, branchIds);
  if (found.length !== branchIds.length) {
    throw new BadRequestError('One or more branches do not belong to this gym', 'INVALID_BRANCH');
  }
}
