import { withTenant, type TenantDb } from '../../config/tenancy.js';
import type { GymRole } from '../../generated/prisma/client.js';
import type { TenantContext } from '../../middlewares/requireGymPermission.js';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../../utils/errors.js';
import { type PaginationMeta, toSkipTake } from '../../utils/pagination.js';
import { existingBranchIds } from '../gyms/branches.repository.js';
import { canManageRole } from '../roles/roles.permissions.js';
import { findUserByEmail } from '../users/users.repository.js';
import * as staffRepository from './staff.repository.js';
import { type StaffData, toStaffData } from './staff.types.js';
import type { AddStaffBody, ListStaffQuery, UpdateStaffBody } from './staff.validation.js';

const staffNotFound = () => new NotFoundError('Staff member not found', 'STAFF_NOT_FOUND');

// ----- Guards ---------------------------------------------------------------------------------

function assertCanManageRole(tenant: TenantContext, role: GymRole): void {
  if (!canManageRole(tenant.role, role)) {
    throw new ForbiddenError(
      `A ${tenant.role} cannot manage or grant the ${role} role`,
      'ROLE_NOT_MANAGEABLE',
    );
  }
}

/**
 * Branch-restricted managers may only manage staff confined to their own branches, and may
 * only grant access to those branches (never "all branches").
 */
function assertBranchScope(tenant: TenantContext, branchIds: string[] | null): void {
  if (tenant.branchIds === null) return;
  const allowed = tenant.branchIds;
  if (branchIds === null || !branchIds.every((id) => allowed.includes(id))) {
    throw new ForbiddenError(
      'You can only manage staff within your own branches',
      'BRANCH_RESTRICTED',
    );
  }
}

async function assertBranchesExist(db: TenantDb, gymId: string, branchIds: string[] | null) {
  if (!branchIds) return;
  const found = await existingBranchIds(db, gymId, branchIds);
  if (found.length !== branchIds.length) {
    throw new BadRequestError('One or more branches do not belong to this gym', 'INVALID_BRANCH');
  }
}

async function assertAnotherOwnerRemains(db: TenantDb, gymId: string): Promise<void> {
  if ((await staffRepository.countActiveOwners(db, gymId)) <= 1) {
    throw new ConflictError('A gym must always have at least one owner', 'LAST_OWNER');
  }
}

/** Loads a staff member the caller is allowed to change (not themselves, not above them). */
async function loadManageableStaff(db: TenantDb, tenant: TenantContext, staffId: string) {
  const target = await staffRepository.findStaffById(db, tenant.gymId, staffId);
  if (!target) throw staffNotFound();
  if (target.userId === tenant.userId) {
    throw new BadRequestError('You cannot change your own staff role', 'CANNOT_MODIFY_SELF');
  }
  assertCanManageRole(tenant, target.role);
  const targetBranches =
    target.branchAccess.length > 0 ? target.branchAccess.map((b) => b.branchId) : null;
  assertBranchScope(tenant, targetBranches);
  return { target, targetBranches };
}

async function reload(db: TenantDb, gymId: string, staffId: string): Promise<StaffData> {
  const staff = await staffRepository.findStaffById(db, gymId, staffId);
  if (!staff) throw staffNotFound();
  return toStaffData(staff);
}

// ----- Use cases ------------------------------------------------------------------------------

export async function listStaff(
  tenant: TenantContext,
  query: ListStaffQuery,
): Promise<{ data: StaffData[]; meta: PaginationMeta }> {
  const { items, total } = await withTenant(tenant, (db) =>
    staffRepository.listStaff(db, tenant.gymId, { status: query.status, ...toSkipTake(query) }),
  );
  return {
    data: items.map(toStaffData),
    meta: { page: query.page, pageSize: query.pageSize, total },
  };
}

/** Adds an existing user as staff, or re-activates a previously revoked staff member. */
export async function addStaff(tenant: TenantContext, input: AddStaffBody): Promise<StaffData> {
  const branchIds = input.branchIds ?? null;
  assertCanManageRole(tenant, input.role);
  assertBranchScope(tenant, branchIds);

  const user = await findUserByEmail(input.email);
  if (!user) {
    throw new NotFoundError(
      'No GymConnect account uses this email. Ask them to sign up first.',
      'USER_NOT_FOUND',
    );
  }

  return withTenant(tenant, async (db) => {
    await staffRepository.lockGymForStaffChange(db, tenant.gymId);
    await assertBranchesExist(db, tenant.gymId, branchIds);

    const existing = await staffRepository.findStaffByUser(db, tenant.gymId, user.id);
    let staffId: string;
    if (existing?.status === 'ACTIVE') {
      throw new ConflictError('This person is already on the staff', 'ALREADY_STAFF');
    } else if (existing) {
      await staffRepository.updateStaff(db, tenant.gymId, existing.id, {
        role: input.role,
        status: 'ACTIVE',
        revokedAt: null,
        addedById: tenant.userId,
      });
      staffId = existing.id;
    } else {
      const created = await staffRepository.createStaff(db, {
        gymId: tenant.gymId,
        userId: user.id,
        role: input.role,
        addedById: tenant.userId,
      });
      staffId = created.id;
    }
    await staffRepository.setBranchAccess(db, tenant.gymId, staffId, branchIds);
    return reload(db, tenant.gymId, staffId);
  });
}

export async function updateStaff(
  tenant: TenantContext,
  staffId: string,
  input: UpdateStaffBody,
): Promise<StaffData> {
  if (input.role) assertCanManageRole(tenant, input.role);
  if (input.branchIds !== undefined) assertBranchScope(tenant, input.branchIds);

  return withTenant(tenant, async (db) => {
    await staffRepository.lockGymForStaffChange(db, tenant.gymId);
    const { target } = await loadManageableStaff(db, tenant, staffId);
    if (target.status !== 'ACTIVE') {
      throw new ConflictError('Re-add a revoked staff member instead of editing', 'STAFF_REVOKED');
    }

    if (input.role && input.role !== target.role) {
      if (target.role === 'OWNER') await assertAnotherOwnerRemains(db, tenant.gymId);
      await staffRepository.updateStaff(db, tenant.gymId, staffId, { role: input.role });
    }
    if (input.branchIds !== undefined) {
      await assertBranchesExist(db, tenant.gymId, input.branchIds);
      await staffRepository.setBranchAccess(db, tenant.gymId, staffId, input.branchIds);
    }
    return reload(db, tenant.gymId, staffId);
  });
}

/** Revokes access immediately (the next request by that user is refused). History is kept. */
export async function revokeStaff(tenant: TenantContext, staffId: string): Promise<void> {
  await withTenant(tenant, async (db) => {
    await staffRepository.lockGymForStaffChange(db, tenant.gymId);
    const { target } = await loadManageableStaff(db, tenant, staffId);
    if (target.status === 'REVOKED') return;
    if (target.role === 'OWNER') await assertAnotherOwnerRemains(db, tenant.gymId);
    await staffRepository.updateStaff(db, tenant.gymId, staffId, {
      status: 'REVOKED',
      revokedAt: new Date(),
    });
  });
}
