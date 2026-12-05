import { type TenantDb, withTenant } from '../../config/tenancy.js';
import type { TenantContext } from '../../middlewares/requireGymPermission.js';
import { fromCalendarDate, todayIn } from '../../utils/dates.js';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../utils/errors.js';
import { type PaginationMeta, toSkipTake } from '../../utils/pagination.js';
import { findBranch } from '../gyms/branches.repository.js';
import { loadTrainerFor } from '../pt/pt.guards.js';
import { listCredits, openCreditsWhere } from '../pt/pt-credits.repository.js';
import { toPtCreditCoreData } from '../pt/pt-credits.types.js';
import { findUserByEmail } from '../users/users.repository.js';
import * as membersRepository from './members.repository.js';
import type { MemberWithCurrent } from './members.repository.js';
import { currentMembership, type MemberData, toMemberData } from './members.types.js';
import type {
  AssignTrainerBody,
  CreateMemberBody,
  ListMembersQuery,
  UpdateMemberBody,
} from './members.validation.js';

export const memberNotFound = () => new NotFoundError('Member not found', 'MEMBER_NOT_FOUND');

// ----- Guards (also used by the subscriptions module) ------------------------------------------

/** Branch-restricted staff work with members whose home branch is one of their branches. */
export function isMemberVisible(tenant: TenantContext, homeBranchId: string): boolean {
  return tenant.branchIds === null || tenant.branchIds.includes(homeBranchId);
}

export function assertBranchInScope(tenant: TenantContext, branchId: string): void {
  if (tenant.branchIds !== null && !tenant.branchIds.includes(branchId)) {
    throw new ForbiddenError('You can only act within your own branches', 'BRANCH_RESTRICTED');
  }
}

/** Loads a member the caller may see; anything else is indistinguishable from "not found". */
export async function loadVisibleMember(
  db: TenantDb,
  tenant: TenantContext,
  memberId: string,
): Promise<MemberWithCurrent> {
  const member = await membersRepository.findMember(db, tenant.gymId, memberId);
  if (!member || !isMemberVisible(tenant, member.homeBranchId)) throw memberNotFound();
  return member;
}

/** A branch of this gym that is open for new members and sales. */
export async function loadOpenBranch(db: TenantDb, gymId: string, branchId: string) {
  const branch = await findBranch(db, gymId, branchId);
  if (!branch)
    throw new BadRequestError('This branch does not belong to the gym', 'INVALID_BRANCH');
  if (!branch.isActive) throw new BadRequestError('This branch is inactive', 'BRANCH_INACTIVE');
  return branch;
}

function assertNotFuture(field: string, value: string | undefined, today: string): void {
  if (value !== undefined && value > today) {
    throw new ValidationError([
      { location: 'body', path: field, message: 'must not be in the future' },
    ]);
  }
}

/** Whether the member has PT sessions they can still use (now or later). */
async function hasOpenPtCredits(db: TenantDb, gymId: string, memberId: string): Promise<boolean> {
  const { items } = await listCredits(
    db,
    { ...openCreditsWhere(db, gymId), memberId },
    { skip: 0, take: 100 },
  );
  return items.some((credit) => {
    const status = toPtCreditCoreData(credit).status;
    return status === 'ACTIVE' || status === 'UPCOMING';
  });
}

async function reload(db: TenantDb, gymId: string, memberId: string): Promise<MemberData> {
  const member = await membersRepository.findMember(db, gymId, memberId);
  if (!member) throw memberNotFound();
  return toMemberData(member);
}

const toDateOrNull = (value: string | null | undefined) =>
  value === undefined ? undefined : value === null ? null : fromCalendarDate(value);

// ----- Use cases ------------------------------------------------------------------------------

export async function listMembers(
  tenant: TenantContext,
  query: ListMembersQuery,
): Promise<{ data: MemberData[]; meta: PaginationMeta }> {
  const { items, total } = await withTenant(tenant, (db) =>
    membersRepository.listMembers(db, tenant.gymId, {
      status: query.status,
      search: query.search,
      homeBranchId: query.homeBranchId,
      visibleBranchIds: tenant.branchIds,
      ...toSkipTake(query),
    }),
  );
  return {
    data: items.map(toMemberData),
    meta: { page: query.page, pageSize: query.pageSize, total },
  };
}

export async function getMember(tenant: TenantContext, memberId: string): Promise<MemberData> {
  return toMemberData(await withTenant(tenant, (db) => loadVisibleMember(db, tenant, memberId)));
}

export async function createMember(
  tenant: TenantContext,
  input: CreateMemberBody,
): Promise<MemberData> {
  assertBranchInScope(tenant, input.homeBranchId);
  return withTenant(tenant, async (db) => {
    const branch = await loadOpenBranch(db, tenant.gymId, input.homeBranchId);
    const today = todayIn(branch.timezone);
    assertNotFuture('joinedOn', input.joinedOn, today);

    const { joinedOn, dateOfBirth, ...fields } = input;
    const { id } = await membersRepository.createMember(db, {
      ...fields,
      gymId: tenant.gymId,
      memberNumber: await membersRepository.nextMemberNumber(db, tenant.gymId),
      joinedOn: fromCalendarDate(joinedOn ?? today),
      dateOfBirth: toDateOrNull(dateOfBirth),
      createdById: tenant.userId,
    });
    return reload(db, tenant.gymId, id);
  });
}

export async function updateMember(
  tenant: TenantContext,
  memberId: string,
  input: UpdateMemberBody,
): Promise<MemberData> {
  return withTenant(tenant, async (db) => {
    const member = await loadVisibleMember(db, tenant, memberId);
    const { status, joinedOn, dateOfBirth, homeBranchId, ...fields } = input;

    let timezone: string | undefined;
    if (homeBranchId !== undefined && homeBranchId !== member.homeBranchId) {
      assertBranchInScope(tenant, homeBranchId);
      timezone = (await loadOpenBranch(db, tenant.gymId, homeBranchId)).timezone;
    }
    if (joinedOn !== undefined) {
      timezone ??= (await findBranch(db, tenant.gymId, member.homeBranchId))?.timezone;
      assertNotFuture('joinedOn', joinedOn, todayIn(timezone ?? 'UTC'));
    }

    let statusChange: { status: 'ACTIVE' | 'ARCHIVED'; archivedAt: Date | null } | undefined;
    if (status === 'ARCHIVED' && member.status !== 'ARCHIVED') {
      const current = currentMembership(member).status;
      if (current !== 'EXPIRED' && current !== 'NONE') {
        throw new ConflictError(
          'This member has a running or upcoming subscription. Cancel it before archiving.',
          'MEMBER_HAS_ACTIVE_SUBSCRIPTION',
        );
      }
      if (await hasOpenPtCredits(db, tenant.gymId, memberId)) {
        throw new ConflictError(
          'This member has unused PT sessions. Cancel them before archiving.',
          'MEMBER_HAS_ACTIVE_PT',
        );
      }
      statusChange = { status: 'ARCHIVED', archivedAt: new Date() };
    } else if (status === 'ACTIVE' && member.status !== 'ACTIVE') {
      statusChange = { status: 'ACTIVE', archivedAt: null };
    }

    await membersRepository.updateMember(db, tenant.gymId, memberId, {
      ...fields,
      ...statusChange,
      ...(homeBranchId !== undefined ? { homeBranchId } : {}),
      ...(joinedOn !== undefined ? { joinedOn: fromCalendarDate(joinedOn) } : {}),
      dateOfBirth: toDateOrNull(dateOfBirth),
    });
    return reload(db, tenant.gymId, memberId);
  });
}

/**
 * Links the member to the GymConnect account that uses the member's email, so the member app
 * can show this gym's membership. Only verified, active accounts can be linked.
 */
export async function linkAccount(tenant: TenantContext, memberId: string): Promise<MemberData> {
  return withTenant(tenant, async (db) => {
    await membersRepository.lockMember(db, tenant.gymId, memberId);
    const member = await loadVisibleMember(db, tenant, memberId);
    if (member.status === 'ARCHIVED') {
      throw new ConflictError('Restore the member before linking an account', 'MEMBER_ARCHIVED');
    }
    if (!member.email) {
      throw new BadRequestError(
        'Add the member’s email first; it must match their GymConnect account',
        'MEMBER_EMAIL_MISSING',
      );
    }
    const user = await findUserByEmail(member.email);
    if (!user || !user.emailVerifiedAt || user.status !== 'ACTIVE') {
      throw new NotFoundError(
        'No verified GymConnect account uses this member’s email',
        'ACCOUNT_NOT_FOUND',
      );
    }
    if (member.userId === user.id) return toMemberData(member);
    if (member.userId) {
      throw new ConflictError(
        'This member is linked to another account. Unlink it first.',
        'MEMBER_ALREADY_LINKED',
      );
    }
    if (await membersRepository.findMemberByUser(db, tenant.gymId, user.id)) {
      throw new ConflictError(
        'That account is already linked to another member of this gym',
        'ACCOUNT_ALREADY_LINKED',
      );
    }
    await membersRepository.updateMember(db, tenant.gymId, memberId, {
      userId: user.id,
      linkedAt: new Date(),
    });
    return reload(db, tenant.gymId, memberId);
  });
}

export async function unlinkAccount(tenant: TenantContext, memberId: string): Promise<MemberData> {
  return withTenant(tenant, async (db) => {
    await loadVisibleMember(db, tenant, memberId);
    await membersRepository.updateMember(db, tenant.gymId, memberId, {
      userId: null,
      linkedAt: null,
    });
    return reload(db, tenant.gymId, memberId);
  });
}

/**
 * Sets (or with null, clears) the member's general trainer. The trainer must be able to train at
 * the member's home branch.
 */
export async function setAssignedTrainer(
  tenant: TenantContext,
  memberId: string,
  input: AssignTrainerBody,
): Promise<MemberData> {
  return withTenant(tenant, async (db) => {
    const member = await loadVisibleMember(db, tenant, memberId);
    if (input.trainerStaffId !== null) {
      await loadTrainerFor(db, tenant.gymId, input.trainerStaffId, member.homeBranchId);
    }
    await membersRepository.updateMember(db, tenant.gymId, memberId, {
      assignedTrainerStaffId: input.trainerStaffId,
    });
    return reload(db, tenant.gymId, memberId);
  });
}
