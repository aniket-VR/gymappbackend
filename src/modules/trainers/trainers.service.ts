import { type TenantDb, withTenant } from '../../config/tenancy.js';
import type { TenantContext } from '../../middlewares/requireGymPermission.js';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../../utils/errors.js';
import { type PaginationMeta, toSkipTake } from '../../utils/pagination.js';
import { hasPermission } from '../roles/roles.permissions.js';
import {
  accessBranchesOf,
  assertBranchesExist,
  assertBranchScope,
  assertCanManageRole,
  staffNotFound,
} from '../staff/staff.guards.js';
import { clearAssignedTrainer } from '../members/members.repository.js';
import { findStaffById } from '../staff/staff.repository.js';
import * as trainersRepository from './trainers.repository.js';
import { type TrainerData, toTrainerData } from './trainers.types.js';
import {
  type CreateTrainerProfileBody,
  type ListTrainersQuery,
  SELF_EDITABLE_FIELDS,
  type UpdateTrainerProfileBody,
} from './trainers.validation.js';

const profileNotFound = () =>
  new NotFoundError('This staff member has no trainer profile', 'TRAINER_PROFILE_NOT_FOUND');

type Target = NonNullable<Awaited<ReturnType<typeof findStaffById>>>;

/**
 * Rules for changing someone ELSE's trainer profile: trainers:manage, plus the same seniority
 * and branch rules as staff management. Changing your own needs only trainers:manage.
 */
function assertCanManageTrainer(tenant: TenantContext, target: Target): void {
  if (!hasPermission(tenant.role, 'trainers:manage')) {
    throw new ForbiddenError('Your role cannot manage trainer profiles', 'INSUFFICIENT_ROLE');
  }
  if (target.userId === tenant.userId) return;
  assertCanManageRole(tenant, target.role);
  assertBranchScope(tenant, accessBranchesOf(target));
}

/**
 * Trainer branches must be real branches of the gym, inside the trainer's own access restriction
 * (if any), and inside the caller's branches (if the caller is restricted).
 */
async function assertValidTrainerBranches(
  db: TenantDb,
  tenant: TenantContext,
  target: Target,
  branchIds: string[],
): Promise<void> {
  await assertBranchesExist(db, tenant.gymId, branchIds);
  const targetAccess = accessBranchesOf(target);
  if (targetAccess && !branchIds.every((id) => targetAccess.includes(id))) {
    throw new BadRequestError(
      'A trainer can only work at branches their staff access allows',
      'BRANCH_OUTSIDE_STAFF_ACCESS',
    );
  }
  if (tenant.branchIds && branchIds.length > 0) assertBranchScope(tenant, branchIds);
}

async function loadActiveTarget(db: TenantDb, tenant: TenantContext, staffId: string) {
  const target = await findStaffById(db, tenant.gymId, staffId);
  if (!target) throw staffNotFound();
  if (target.status !== 'ACTIVE') {
    throw new ConflictError('This staff member has been revoked', 'STAFF_REVOKED');
  }
  return target;
}

/** Branch-restricted viewers see trainers who work at one of their branches, and themselves. */
function isTrainerVisible(tenant: TenantContext, trainer: TrainerData): boolean {
  if (tenant.branchIds === null || trainer.userId === tenant.userId) return true;
  const allowed = tenant.branchIds;
  return trainer.branchIds.some((id) => allowed.includes(id));
}

async function reload(db: TenantDb, gymId: string, staffId: string): Promise<TrainerData> {
  const trainer = await trainersRepository.findTrainerProfile(db, gymId, staffId);
  if (!trainer) throw profileNotFound();
  return toTrainerData(trainer);
}

// ----- Use cases ------------------------------------------------------------------------------

/** The gym's trainer directory: active staff with a trainer profile. Needs trainers:read. */
export async function listTrainers(
  tenant: TenantContext,
  query: ListTrainersQuery,
): Promise<{ data: TrainerData[]; meta: PaginationMeta }> {
  const { items, total } = await withTenant(tenant, (db) =>
    trainersRepository.listTrainers(db, tenant.gymId, {
      specialization: query.specialization,
      branchId: query.branchId,
      visibleBranchIds: tenant.branchIds,
      ...toSkipTake(query),
    }),
  );
  return {
    data: items.map(toTrainerData),
    meta: { page: query.page, pageSize: query.pageSize, total },
  };
}

export async function getTrainerProfile(
  tenant: TenantContext,
  staffId: string,
): Promise<TrainerData> {
  const trainer = await withTenant(tenant, (db) => reload(db, tenant.gymId, staffId));
  if (!isTrainerVisible(tenant, trainer)) throw profileNotFound();
  return trainer;
}

export async function createTrainerProfile(
  tenant: TenantContext,
  staffId: string,
  input: CreateTrainerProfileBody,
): Promise<TrainerData> {
  return withTenant(tenant, async (db) => {
    const target = await loadActiveTarget(db, tenant, staffId);
    assertCanManageTrainer(tenant, target);
    if (await trainersRepository.findTrainerProfile(db, tenant.gymId, staffId)) {
      throw new ConflictError(
        'This staff member already has a trainer profile',
        'TRAINER_PROFILE_EXISTS',
      );
    }
    await assertValidTrainerBranches(db, tenant, target, input.branchIds);

    const { branchIds, certifications, ...fields } = input;
    await trainersRepository.createTrainerProfile(db, {
      ...fields,
      certifications,
      gymId: tenant.gymId,
      staffId,
    });
    await trainersRepository.setTrainerBranches(db, tenant.gymId, staffId, branchIds);
    return reload(db, tenant.gymId, staffId);
  });
}

/**
 * A trainer may edit their own descriptive fields (bio, specialisations, ...). Branches and
 * public visibility, and anyone else's profile, need trainers:manage.
 */
export async function updateTrainerProfile(
  tenant: TenantContext,
  staffId: string,
  input: UpdateTrainerProfileBody,
): Promise<TrainerData> {
  return withTenant(tenant, async (db) => {
    const target = await loadActiveTarget(db, tenant, staffId);
    const isSelf = target.userId === tenant.userId;
    const canManage = hasPermission(tenant.role, 'trainers:manage');

    if (!isSelf || canManage) {
      assertCanManageTrainer(tenant, target);
    } else {
      const restricted = Object.keys(input).filter(
        (key) => !(SELF_EDITABLE_FIELDS as readonly string[]).includes(key),
      );
      if (restricted.length > 0) {
        throw new ForbiddenError(
          `Only a manager can change: ${restricted.join(', ')}`,
          'TRAINER_FIELDS_RESTRICTED',
        );
      }
    }

    if (!(await trainersRepository.findTrainerProfile(db, tenant.gymId, staffId))) {
      throw profileNotFound();
    }

    const { branchIds, certifications, ...fields } = input;
    if (branchIds !== undefined) {
      await assertValidTrainerBranches(db, tenant, target, branchIds);
      await trainersRepository.setTrainerBranches(db, tenant.gymId, staffId, branchIds);
    }
    await trainersRepository.updateTrainerProfile(db, tenant.gymId, staffId, {
      ...fields,
      ...(certifications !== undefined ? { certifications } : {}),
    });
    return reload(db, tenant.gymId, staffId);
  });
}

/** Removes the trainer profile (the staff record and its role are untouched). */
export async function deleteTrainerProfile(tenant: TenantContext, staffId: string): Promise<void> {
  await withTenant(tenant, async (db) => {
    const target = await findStaffById(db, tenant.gymId, staffId);
    if (!target) throw staffNotFound();
    assertCanManageTrainer(tenant, target);
    if (!(await trainersRepository.findTrainerProfile(db, tenant.gymId, staffId))) {
      throw profileNotFound();
    }
    await trainersRepository.deleteTrainerProfile(db, tenant.gymId, staffId);
    await clearAssignedTrainer(db, tenant.gymId, staffId);
  });
}
