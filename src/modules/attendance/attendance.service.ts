import { type TenantDb, withTenant } from '../../config/tenancy.js';
import { canAccessBranch, type TenantContext } from '../../middlewares/requireGymPermission.js';
import { type CalendarDate, dateString, fromCalendarDate, todayIn } from '../../utils/dates.js';
import { AppError, ConflictError, ForbiddenError, NotFoundError } from '../../utils/errors.js';
import { type PaginationMeta, toSkipTake } from '../../utils/pagination.js';
import { findBranch } from '../gyms/branches.repository.js';
import { findGymById } from '../gyms/gyms.repository.js';
import { lockMember } from '../members/members.repository.js';
import { Outbox } from '../notifications/notifications.outbox.js';
import { loadSettings } from '../notifications/notifications.repository.js';
import * as templates from '../notifications/notifications.templates.js';
import {
  assertBranchInScope,
  isMemberVisible,
  loadOpenBranch,
  memberNotFound,
} from '../members/members.service.js';
import { hasPermission } from '../roles/roles.permissions.js';
import { subscriptionStatus } from '../subscriptions/subscriptions.rules.js';
import * as repository from './attendance.repository.js';
import {
  type CheckInDecision,
  checkInDecision,
  type CheckInRefusal,
  isOverridable,
  REFUSAL_MESSAGES,
} from './attendance.rules.js';
import {
  type CheckInData,
  type EligibilityData,
  type MembershipAtCheckIn,
  toCheckInData,
} from './attendance.types.js';
import type {
  CheckInBody,
  CodeQuery,
  EligibilityQuery,
  ListCheckInsQuery,
  VoidCheckInBody,
} from './attendance.validation.js';
import { checkInCodes } from './check-in-codes.js';

const checkInNotFound = () => new NotFoundError('Check-in not found', 'CHECK_IN_NOT_FOUND');

/** 409 with the refusal as the code, and whether the caller could override it. */
export function refusalError(reason: CheckInRefusal, canOverride: boolean): AppError {
  return new AppError(409, reason, REFUSAL_MESSAGES[reason], [{ refusal: reason, canOverride }]);
}

export function alreadyCheckedIn(): ConflictError {
  return new ConflictError('This member has already checked in today', 'ALREADY_CHECKED_IN');
}

export interface Evaluation {
  today: CalendarDate;
  existing: repository.CheckInWithDetails | null;
  decision: CheckInDecision;
  membership: MembershipAtCheckIn | null;
}

/**
 * Everything the check-in rules need, for one member at one branch today (the branch's time
 * zone). Call it with the member row locked when the result leads to a write.
 */
export async function evaluateCheckIn(
  db: TenantDb,
  gymId: string,
  member: { id: string; status: string },
  branch: { id: string; timezone: string },
): Promise<Evaluation> {
  const today = todayIn(branch.timezone);
  // One after another: they share the transaction's connection.
  const existing = await repository.findLiveCheckInOn(db, gymId, member.id, today);
  const rows = await repository.subscriptionsForCheckIn(db, gymId, member.id, today);
  const hasEnded = await repository.hasEndedSubscription(db, gymId, member.id, today);
  const subs = rows.map((row) => {
    const startDate = dateString(row.startDate);
    const endDate = dateString(row.endDate);
    const freezes = row.freezes.map((f) => ({
      startDate: dateString(f.startDate),
      endDate: dateString(f.endDate),
    }));
    return {
      row,
      startDate,
      endDate,
      status: subscriptionStatus({ startDate, endDate, cancelled: false, freezes }, today),
    };
  });
  const decision = checkInDecision({
    memberArchived: member.status === 'ARCHIVED',
    branchId: branch.id,
    hasEndedSubscription: hasEnded,
    subscriptions: subs.map((s) => ({
      id: s.row.id,
      status: s.status,
      allowedBranchIds: s.row.allowedBranchIds,
      sessionLimit: s.row.sessionLimit,
      sessionsUsed: s.row._count.checkIns,
    })),
  });
  // The running subscription, else the next one (rows are ordered by start date).
  const shown =
    subs.find((s) => s.status === 'ACTIVE' || s.status === 'FROZEN') ??
    subs.find((s) => s.status === 'UPCOMING');
  const membership = shown
    ? {
        subscriptionId: shown.row.id,
        planName: shown.row.planName,
        status: shown.status,
        startDate: shown.startDate,
        endDate: shown.endDate,
        sessionLimit: shown.row.sessionLimit,
        sessionsUsed: shown.row._count.checkIns,
      }
    : null;
  return { today, existing, decision, membership };
}

/** A member the caller can see (404 otherwise), locked for the rest of the transaction. */
async function loadVisibleMemberLocked(db: TenantDb, tenant: TenantContext, memberId: string) {
  if (!(await lockMember(db, tenant.gymId, memberId))) throw memberNotFound();
  const member = await db.member.findUnique({
    where: { gymId_id: { gymId: tenant.gymId, id: memberId } },
    select: { id: true, status: true, homeBranchId: true },
  });
  if (!member || !isMemberVisible(tenant, member.homeBranchId)) throw memberNotFound();
  return member;
}

export async function getEligibility(
  tenant: TenantContext,
  query: EligibilityQuery,
): Promise<EligibilityData> {
  assertBranchInScope(tenant, query.branchId);
  return withTenant(tenant, async (db) => {
    const branch = await loadOpenBranch(db, tenant.gymId, query.branchId);
    const member = await db.member.findUnique({
      where: { gymId_id: { gymId: tenant.gymId, id: query.memberId } },
      select: { id: true, status: true, homeBranchId: true },
    });
    if (!member || !isMemberVisible(tenant, member.homeBranchId)) throw memberNotFound();
    const { today, existing, decision, membership } = await evaluateCheckIn(
      db,
      tenant.gymId,
      member,
      branch,
    );
    const refusal = decision.allowed ? null : decision.reason;
    return {
      memberId: member.id,
      branchId: branch.id,
      visitDate: today,
      allowed: decision.allowed && !existing,
      refusal,
      message: refusal
        ? REFUSAL_MESSAGES[refusal]
        : existing
          ? 'This member has already checked in today'
          : null,
      canOverride:
        !existing &&
        refusal !== null &&
        isOverridable(refusal) &&
        hasPermission(tenant.role, 'attendance:manage'),
      alreadyCheckedIn: existing ? toCheckInData(existing) : null,
      membership,
    };
  });
}

/**
 * Front-desk check-in. Refused members answer 409 with the refusal as the code; OWNER/MANAGER
 * may let them in with `overrideReason`, which is recorded together with the refusal.
 */
export async function checkIn(tenant: TenantContext, input: CheckInBody): Promise<CheckInData> {
  assertBranchInScope(tenant, input.branchId);
  const canOverride = hasPermission(tenant.role, 'attendance:manage');
  const outbox = new Outbox();
  const result = await withTenant(tenant, async (db) => {
    const branch = await loadOpenBranch(db, tenant.gymId, input.branchId);
    const member = await loadVisibleMemberLocked(db, tenant, input.memberId);
    const { today, existing, decision } = await evaluateCheckIn(db, tenant.gymId, member, branch);
    if (existing) throw alreadyCheckedIn();

    let override: { overrideCode: string; overrideReason: string } | null = null;
    if (!decision.allowed) {
      const overridable = isOverridable(decision.reason);
      if (input.overrideReason === undefined || !overridable) {
        throw refusalError(decision.reason, overridable && canOverride);
      }
      if (!canOverride) {
        throw new ForbiddenError(
          'Only an owner or manager can let in a member the check-in rules refuse',
          'OVERRIDE_NOT_ALLOWED',
        );
      }
      override = { overrideCode: decision.reason, overrideReason: input.overrideReason };
    }

    const created = await repository.createCheckIn(db, {
      gymId: tenant.gymId,
      memberId: member.id,
      branchId: branch.id,
      subscriptionId: decision.subscriptionId,
      visitDate: fromCalendarDate(today),
      method: 'DESK',
      recordedById: tenant.userId,
      ...override,
    });
    const data = toCheckInData(created);
    // Desk check-ins only (members see their own QR check-ins): "your membership was used".
    if ((await loadSettings(db, tenant.gymId)).checkInNotice) {
      const gym = await findGymById(tenant.gymId, db);
      await outbox.notifyMember(db, {
        gymId: tenant.gymId,
        memberId: member.id,
        content: templates.checkIn({
          gymId: tenant.gymId,
          gymName: gym?.name ?? 'your gym',
          branchName: data.branchName,
          checkInId: data.id,
          time: new Intl.DateTimeFormat('en-IN', {
            timeZone: branch.timezone,
            hour: 'numeric',
            minute: '2-digit',
          }).format(created.checkedInAt),
        }),
      });
    }
    return data;
  });
  outbox.flush();
  return result;
}

async function loadVisibleCheckIn(db: TenantDb, tenant: TenantContext, checkInId: string) {
  const row = await repository.findCheckIn(db, tenant.gymId, checkInId);
  if (!row || !canAccessBranch(tenant, row.branchId)) throw checkInNotFound();
  return row;
}

export async function getCheckIn(tenant: TenantContext, checkInId: string): Promise<CheckInData> {
  return toCheckInData(await withTenant(tenant, (db) => loadVisibleCheckIn(db, tenant, checkInId)));
}

/** Check-ins at the caller's branches (all branches when unrestricted), newest first. */
export async function listCheckIns(
  tenant: TenantContext,
  query: ListCheckInsQuery,
): Promise<{ data: CheckInData[]; meta: PaginationMeta }> {
  if (query.branchId) assertBranchInScope(tenant, query.branchId);
  const branchFilter = query.branchId
    ? { branchId: query.branchId }
    : tenant.branchIds
      ? { branchId: { in: tenant.branchIds } }
      : {};
  const dateFilter =
    query.from || query.to
      ? {
          visitDate: {
            ...(query.from ? { gte: fromCalendarDate(query.from) } : {}),
            ...(query.to ? { lte: fromCalendarDate(query.to) } : {}),
          },
        }
      : {};
  const statusFilter =
    query.status === 'LIVE'
      ? { voidedAt: null }
      : query.status === 'VOIDED'
        ? { voidedAt: { not: null } }
        : {};
  const { items, total } = await withTenant(tenant, (db) =>
    repository.listCheckIns(
      db,
      {
        gymId: tenant.gymId,
        ...branchFilter,
        ...(query.memberId ? { memberId: query.memberId } : {}),
        ...dateFilter,
        ...statusFilter,
      },
      toSkipTake(query),
    ),
  );
  return {
    data: items.map(toCheckInData),
    meta: { page: query.page, pageSize: query.pageSize, total },
  };
}

/** Voids a check-in made by mistake. It stays for history and no longer counts as a visit. */
export async function voidCheckIn(
  tenant: TenantContext,
  checkInId: string,
  input: VoidCheckInBody,
): Promise<CheckInData> {
  return withTenant(tenant, async (db) => {
    await loadVisibleCheckIn(db, tenant, checkInId);
    const voided = await repository.voidCheckIn(db, tenant.gymId, checkInId, {
      voidedById: tenant.userId,
      voidReason: input.reason,
    });
    if (!voided)
      throw new ConflictError('This check-in is already voided', 'CHECK_IN_ALREADY_VOIDED');
    const row = await repository.findCheckIn(db, tenant.gymId, checkInId);
    if (!row) throw checkInNotFound();
    return toCheckInData(row);
  });
}

/** The current QR code for a branch's check-in screen. */
export async function issueCheckInCode(
  tenant: TenantContext,
  query: CodeQuery,
): Promise<{ branchId: string; code: string; refreshAt: string; expiresAt: string }> {
  assertBranchInScope(tenant, query.branchId);
  await withTenant(tenant, async (db) => {
    const branch = await findBranch(db, tenant.gymId, query.branchId);
    if (!branch) throw new NotFoundError('Branch not found', 'BRANCH_NOT_FOUND');
    if (!branch.isActive) {
      throw new ConflictError('This branch is inactive', 'BRANCH_INACTIVE');
    }
  });
  const issued = checkInCodes.issue(tenant.gymId, query.branchId);
  return {
    branchId: query.branchId,
    code: issued.code,
    refreshAt: issued.refreshAt.toISOString(),
    expiresAt: issued.expiresAt.toISOString(),
  };
}
