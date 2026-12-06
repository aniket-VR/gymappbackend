import { type TenantDb, withTenant } from '../../config/tenancy.js';
import type { TenantContext } from '../../middlewares/requireGymPermission.js';
import { addDays, dateString, fromCalendarDate, todayIn } from '../../utils/dates.js';
import { ConflictError, NotFoundError, ValidationError } from '../../utils/errors.js';
import { type PaginationMeta, toSkipTake } from '../../utils/pagination.js';
import { lockMember } from '../members/members.repository.js';
import {
  assertBranchInScope,
  isMemberVisible,
  loadOpenBranch,
  loadVisibleMember,
} from '../members/members.service.js';
import { hasPermission } from '../roles/roles.permissions.js';
import { findGymById } from '../gyms/gyms.repository.js';
import { Outbox } from '../notifications/notifications.outbox.js';
import { loadSettings } from '../notifications/notifications.repository.js';
import * as templates from '../notifications/notifications.templates.js';
import { findStaffProfile } from '../staff/staff-profiles.repository.js';
import { assertDiscountAllowed } from '../subscriptions/subscriptions.guards.js';
import { findSubscription } from '../subscriptions/subscriptions.repository.js';
import { loadTrainerFor } from './pt.guards.js';
import { SESSION_BACKDATE_DAYS, sessionDateProblem } from './pt.rules.js';
import * as repository from './pt-credits.repository.js';
import type { CreditWithDetails } from './pt-credits.repository.js';
import {
  creditDates,
  type PtCreditCoreData,
  type PtCreditData,
  toPtCreditCoreData,
  toPtCreditData,
} from './pt-credits.types.js';
import {
  type ListCreditsQuery,
  type LogSessionBody,
  PT_START_WINDOW,
  type SellPtPackageBody,
  type TrainerBody,
  type VoidSessionBody,
} from './pt-credits.validation.js';
import { findPtPackage } from './pt-packages.repository.js';

const creditNotFound = () => new NotFoundError('PT credit not found', 'PT_CREDIT_NOT_FOUND');
const invalid = (path: string, message: string) =>
  new ValidationError([{ location: 'body', path, message }]);

/** A credit of a member the caller (front desk or manager) may see. */
async function loadVisibleCredit(
  db: TenantDb,
  tenant: TenantContext,
  creditId: string,
): Promise<CreditWithDetails> {
  const credit = await repository.findCredit(db, tenant.gymId, creditId);
  if (!credit || !isMemberVisible(tenant, credit.member.homeBranchId)) throw creditNotFound();
  return credit;
}

async function reload(db: TenantDb, gymId: string, creditId: string): Promise<CreditWithDetails> {
  const credit = await repository.findCredit(db, gymId, creditId);
  if (!credit) throw creditNotFound();
  return credit;
}

// ----- Front desk and managers ----------------------------------------------------------------

export async function listMemberCredits(
  tenant: TenantContext,
  memberId: string,
  query: ListCreditsQuery,
): Promise<{ data: PtCreditData[]; meta: PaginationMeta }> {
  const { items, total } = await withTenant(tenant, async (db) => {
    await loadVisibleMember(db, tenant, memberId);
    return repository.listCredits(db, { gymId: tenant.gymId, memberId }, toSkipTake(query));
  });
  return {
    data: items.map(toPtCreditData),
    meta: { page: query.page, pageSize: query.pageSize, total },
  };
}

export async function getCredit(tenant: TenantContext, creditId: string): Promise<PtCreditData> {
  return toPtCreditData(await withTenant(tenant, (db) => loadVisibleCredit(db, tenant, creditId)));
}

/** Sells a PT package: its sessions, to be used with one trainer within its validity. */
export async function sellPtPackage(
  tenant: TenantContext,
  memberId: string,
  input: SellPtPackageBody,
): Promise<PtCreditData> {
  return withTenant(tenant, async (db) => {
    await lockMember(db, tenant.gymId, memberId);
    const member = await loadVisibleMember(db, tenant, memberId);
    if (member.status === 'ARCHIVED') {
      throw new ConflictError('Restore the member before selling PT', 'MEMBER_ARCHIVED');
    }
    const branchId = input.branchId ?? member.homeBranchId;
    assertBranchInScope(tenant, branchId);
    const branch = await loadOpenBranch(db, tenant.gymId, branchId);

    const pkg = await findPtPackage(db, tenant.gymId, input.packageId);
    if (!pkg) throw new NotFoundError('PT package not found', 'PT_PACKAGE_NOT_FOUND');
    if (pkg.status !== 'ACTIVE') {
      throw new ConflictError(
        'This PT package is archived and no longer sold',
        'PT_PACKAGE_ARCHIVED',
      );
    }
    const trainer = await loadTrainerFor(db, tenant.gymId, input.trainerStaffId, branchId);

    const today = todayIn(branch.timezone);
    const startDate = input.startDate ?? today;
    if (
      startDate < addDays(today, -PT_START_WINDOW.pastDays) ||
      startDate > addDays(today, PT_START_WINDOW.futureDays)
    ) {
      throw invalid(
        'startDate',
        `must be within ${PT_START_WINDOW.pastDays} days before and ${PT_START_WINDOW.futureDays} days after today (${today})`,
      );
    }
    assertDiscountAllowed(tenant, pkg.pricePaise, input.discountPaise);

    const { id } = await repository.createCredit(db, {
      gymId: tenant.gymId,
      memberId,
      trainerStaffId: trainer.staffId,
      branchId,
      source: 'PACKAGE',
      packageId: pkg.id,
      name: pkg.name,
      sessionsTotal: pkg.sessionCount,
      startDate: fromCalendarDate(startDate),
      endDate: fromCalendarDate(addDays(startDate, pkg.validityDays - 1)),
      pricePaise: pkg.pricePaise,
      discountPaise: input.discountPaise,
      discountReason: input.discountPaise > 0 ? (input.discountReason ?? null) : null,
      totalPaise: pkg.pricePaise - input.discountPaise,
      gstRateBps: pkg.gstRateBps,
      soldById: tenant.userId,
    });
    return toPtCreditData(await reload(db, tenant.gymId, id));
  });
}

/**
 * Starts using the PT sessions included in a membership subscription, with a trainer. The credit
 * follows the subscription: same dates (including freezes), unusable once it is cancelled.
 */
export async function activatePlanSessions(
  tenant: TenantContext,
  subscriptionId: string,
  input: TrainerBody,
): Promise<PtCreditData> {
  return withTenant(tenant, async (db) => {
    const first = await findSubscription(db, tenant.gymId, subscriptionId);
    if (!first || !isMemberVisible(tenant, first.member.homeBranchId)) {
      throw new NotFoundError('Subscription not found', 'SUBSCRIPTION_NOT_FOUND');
    }
    await lockMember(db, tenant.gymId, first.memberId);
    const sub = await findSubscription(db, tenant.gymId, subscriptionId);
    if (!sub) throw new NotFoundError('Subscription not found', 'SUBSCRIPTION_NOT_FOUND');
    if (sub.cancelledAt) {
      throw new ConflictError('This subscription was cancelled', 'SUBSCRIPTION_CANCELLED');
    }
    if (sub.ptSessionsIncluded === 0) {
      throw new ConflictError('This plan includes no PT sessions', 'NO_PT_INCLUDED');
    }
    if (dateString(sub.endDate) < todayIn(sub.branch.timezone)) {
      throw new ConflictError('This subscription has ended', 'SUBSCRIPTION_ENDED');
    }
    if (await repository.findCreditBySubscription(db, tenant.gymId, sub.id)) {
      throw new ConflictError(
        "This subscription's PT sessions are already activated",
        'PT_ALREADY_ACTIVATED',
      );
    }
    const trainer = await loadTrainerFor(db, tenant.gymId, input.trainerStaffId, sub.branchId);
    const { id } = await repository.createCredit(db, {
      gymId: tenant.gymId,
      memberId: sub.memberId,
      trainerStaffId: trainer.staffId,
      branchId: sub.branchId,
      source: 'PLAN',
      subscriptionId: sub.id,
      name: sub.planName,
      sessionsTotal: sub.ptSessionsIncluded,
      soldById: tenant.userId,
    });
    return toPtCreditData(await reload(db, tenant.gymId, id));
  });
}

/** Hands the remaining sessions to another trainer. Past sessions keep who delivered them. */
export async function changeTrainer(
  tenant: TenantContext,
  creditId: string,
  input: TrainerBody,
): Promise<PtCreditData> {
  return withTenant(tenant, async (db) => {
    const credit = await loadVisibleCredit(db, tenant, creditId);
    if (creditDates(credit).cancelled) {
      throw new ConflictError('This PT credit was cancelled', 'PT_CREDIT_CANCELLED');
    }
    const trainer = await loadTrainerFor(db, tenant.gymId, input.trainerStaffId, credit.branchId);
    await repository.updateCredit(db, tenant.gymId, creditId, { trainerStaffId: trainer.staffId });
    return toPtCreditData(await reload(db, tenant.gymId, creditId));
  });
}

/** Cancels a PT credit (unused sessions are forfeited; refunds come with payments). */
export async function cancelCredit(
  tenant: TenantContext,
  creditId: string,
  input: { reason: string },
): Promise<PtCreditData> {
  return withTenant(tenant, async (db) => {
    const credit = await loadVisibleCredit(db, tenant, creditId);
    if (credit.cancelledAt) {
      throw new ConflictError('This PT credit was already cancelled', 'PT_CREDIT_CANCELLED');
    }
    await repository.updateCredit(db, tenant.gymId, creditId, {
      cancelledAt: new Date(),
      cancelledById: tenant.userId,
      cancelReason: input.reason,
    });
    return toPtCreditData(await reload(db, tenant.gymId, creditId));
  });
}

// ----- Sessions -------------------------------------------------------------------------------

/**
 * Logs a delivered session, using one credit. The credit's trainer may log their own sessions;
 * pt:manage may log for any trainer (members within their branches). Everyone else gets 404.
 */
export async function logSession(
  tenant: TenantContext,
  creditId: string,
  input: LogSessionBody,
): Promise<PtCreditCoreData> {
  const outbox = new Outbox();
  const result = await withTenant(tenant, async (db) => {
    const credit = await repository.findCredit(db, tenant.gymId, creditId);
    const isTrainer = credit?.trainerStaffId === tenant.staffId;
    const isManager =
      hasPermission(tenant.role, 'pt:manage') &&
      credit !== null &&
      isMemberVisible(tenant, credit.member.homeBranchId);
    if (!credit || (!isTrainer && !isManager)) throw creditNotFound();

    const dates = creditDates(credit);
    if (dates.cancelled) {
      throw new ConflictError('This PT credit was cancelled', 'PT_CREDIT_CANCELLED');
    }
    if (credit.trainer.status !== 'ACTIVE') {
      throw new ConflictError(
        "This credit's trainer no longer works here; change the trainer first",
        'TRAINER_INACTIVE',
      );
    }
    const today = todayIn(credit.branch.timezone);
    const sessionDate = input.sessionDate ?? today;
    const problem = sessionDateProblem(
      dates,
      sessionDate,
      today,
      addDays(today, -SESSION_BACKDATE_DAYS),
      dates.frozen,
    );
    if (problem) throw invalid('sessionDate', problem);

    if (!(await repository.useSession(db, tenant.gymId, creditId))) {
      throw new ConflictError('No sessions left on this PT credit', 'NO_SESSIONS_LEFT');
    }
    // The trainer's rate now; later rate changes do not reprice delivered sessions.
    const pay = await findStaffProfile(db, tenant.gymId, credit.trainerStaffId);
    await repository.createSession(db, {
      gymId: tenant.gymId,
      creditId,
      memberId: credit.memberId,
      trainerStaffId: credit.trainerStaffId,
      sessionDate: fromCalendarDate(sessionDate),
      notes: input.notes ?? null,
      commissionPaise: pay?.ptSessionRatePaise ?? 0,
      loggedById: tenant.userId,
    });
    const data = toPtCreditCoreData(await reload(db, tenant.gymId, creditId));
    await notifySession(db, outbox, tenant.gymId, data, sessionDate, false);
    return data;
  });
  outbox.flush();
  return result;
}

/** Tells the member about a logged or voided PT session, if the gym has PT activity notices on. */
async function notifySession(
  db: TenantDb,
  outbox: Outbox,
  gymId: string,
  credit: PtCreditCoreData,
  sessionDate: string,
  voided: boolean,
): Promise<void> {
  if (!(await loadSettings(db, gymId)).ptActivity) return;
  const gym = await findGymById(gymId, db);
  if (!gym) return;
  await outbox.notifyMember(db, {
    gymId,
    memberId: credit.memberId,
    content: templates.ptSession({
      gymId,
      gymName: gym.name,
      creditId: credit.id,
      trainerName: credit.trainer.fullName,
      sessionDate,
      sessionsLeft: credit.sessionsLeft,
      voided,
    }),
  });
}

/** Voids a session logged by mistake and gives the session back. */
export async function voidSession(
  tenant: TenantContext,
  creditId: string,
  sessionId: string,
  input: VoidSessionBody,
): Promise<PtCreditData> {
  const outbox = new Outbox();
  const result = await withTenant(tenant, async (db) => {
    await loadVisibleCredit(db, tenant, creditId);
    const session = await repository.findSession(db, tenant.gymId, creditId, sessionId);
    if (!session) {
      throw new NotFoundError('PT session not found', 'PT_SESSION_NOT_FOUND');
    }
    const voided = await repository.voidSession(db, tenant.gymId, creditId, sessionId, {
      voidedById: tenant.userId,
      voidReason: input.reason,
    });
    if (!voided) {
      throw new ConflictError('This session was already voided', 'SESSION_ALREADY_VOIDED');
    }
    await repository.returnSession(db, tenant.gymId, creditId);
    const data = toPtCreditData(await reload(db, tenant.gymId, creditId));
    await notifySession(db, outbox, tenant.gymId, data, dateString(session.sessionDate), true);
    return data;
  });
  outbox.flush();
  return result;
}
