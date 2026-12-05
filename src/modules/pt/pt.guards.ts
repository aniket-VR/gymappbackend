import type { TenantDb } from '../../config/tenancy.js';
import { BadRequestError } from '../../utils/errors.js';
import { findStaffById } from '../staff/staff.repository.js';
import { findTrainerProfile } from '../trainers/trainers.repository.js';

/**
 * A staff member who can train members at `branchId`: active, with a trainer profile, and (if
 * their profile lists branches) working at that branch.
 */
export async function loadTrainerFor(
  db: TenantDb,
  gymId: string,
  staffId: string,
  branchId: string,
): Promise<{ staffId: string; userId: string; fullName: string }> {
  const staff = await findStaffById(db, gymId, staffId);
  if (!staff || staff.status !== 'ACTIVE') {
    throw new BadRequestError('This trainer is not an active staff member', 'INVALID_TRAINER');
  }
  const profile = await findTrainerProfile(db, gymId, staffId);
  if (!profile) {
    throw new BadRequestError('This staff member has no trainer profile', 'NOT_A_TRAINER');
  }
  if (profile.branches.length > 0 && !profile.branches.some((b) => b.branchId === branchId)) {
    throw new BadRequestError('This trainer does not work at that branch', 'TRAINER_NOT_AT_BRANCH');
  }
  return { staffId: staff.id, userId: staff.userId, fullName: staff.user.fullName };
}
