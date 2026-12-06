import { withTenant, withUserContext } from '../../config/tenancy.js';
import { dateString, fromCalendarDate } from '../../utils/dates.js';
import { BadRequestError, ForbiddenError, NotFoundError } from '../../utils/errors.js';
import { type PaginationMeta, toSkipTake } from '../../utils/pagination.js';
import { assertFeature, assertWritable, loadEntitlement } from '../billing/billing.entitlement.js';
import { findGymById } from '../gyms/gyms.repository.js';
import { lockMember } from '../members/members.repository.js';
import { loadOpenBranch } from '../members/members.service.js';
import * as repository from './attendance.repository.js';
import { alreadyCheckedIn, evaluateCheckIn, refusalError } from './attendance.service.js';
import type { MyCheckInData, SelfCheckInResult } from './attendance.types.js';
import type { ListMyCheckInsQuery, SelfCheckInBody } from './attendance.validation.js';
import { checkInCodes } from './check-in-codes.js';

/**
 * Self check-in from the member app with the code shown at the branch. The gym and branch come
 * from the code, which only this server can sign; the member is the caller's own record there.
 * Same rules as the front desk, without overrides.
 */
export async function selfCheckIn(
  userId: string,
  input: SelfCheckInBody,
): Promise<SelfCheckInResult> {
  const target = checkInCodes.verify(input.code);
  if (!target) {
    throw new BadRequestError(
      'This check-in code is invalid or has expired. Scan the code on the screen again.',
      'INVALID_CHECK_IN_CODE',
    );
  }
  const { gymId, branchId } = target;
  const gym = await findGymById(gymId);
  if (!gym) throw new BadRequestError('This check-in code is invalid', 'INVALID_CHECK_IN_CODE');
  if (gym.status !== 'ACTIVE') throw new ForbiddenError('This gym is suspended', 'GYM_SUSPENDED');

  return withTenant({ gymId, userId }, async (db) => {
    // The gym's platform subscription: not while read-only, and only on tiers with QR check-in.
    const entitlement = await loadEntitlement(db, gymId);
    assertWritable(entitlement);
    assertFeature(entitlement, 'SELF_CHECK_IN');
    const own = await repository.findMemberOfUser(db, gymId, userId);
    if (!own) {
      throw new NotFoundError(
        'Your account is not linked to a membership at this gym. Ask the front desk.',
        'NOT_A_MEMBER',
      );
    }
    // Lock, then re-read: the status may have changed before the lock was taken.
    await lockMember(db, gymId, own.id);
    const member = (await repository.findMemberOfUser(db, gymId, userId)) ?? own;
    const branch = await loadOpenBranch(db, gymId, branchId);

    const { today, existing, decision, membership } = await evaluateCheckIn(
      db,
      gymId,
      member,
      branch,
    );
    if (existing) throw alreadyCheckedIn();
    if (!decision.allowed) throw refusalError(decision.reason, false);

    const created = await repository.createCheckIn(db, {
      gymId,
      memberId: member.id,
      branchId: branch.id,
      subscriptionId: decision.subscriptionId,
      visitDate: fromCalendarDate(today),
      method: 'QR',
      recordedById: userId,
    });
    return {
      id: created.id,
      memberId: member.id,
      gymName: gym.name,
      branchName: created.branch.name,
      visitDate: today,
      checkedInAt: created.checkedInAt.toISOString(),
      method: created.method,
      membership: membership && {
        planName: membership.planName,
        status: membership.status,
        startDate: membership.startDate,
        endDate: membership.endDate,
        sessionLimit: membership.sessionLimit,
        // Including this visit.
        sessionsUsed: membership.sessionsUsed + 1,
      },
    };
  });
}

/** The user's own visits across their gyms (or one membership), newest first. Voided excluded. */
export async function listMyCheckIns(
  userId: string,
  query: ListMyCheckInsQuery,
): Promise<{ data: MyCheckInData[]; meta: PaginationMeta }> {
  // User context: the member_self_read policies expose only the user's own rows; the filter on
  // member.userId says the same thing explicitly.
  const where = {
    voidedAt: null,
    member: { userId },
    ...(query.memberId ? { memberId: query.memberId } : {}),
  };
  const { items, total } = await withUserContext(userId, async (db) => ({
    items: await db.checkIn.findMany({
      where,
      orderBy: [{ checkedInAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        memberId: true,
        visitDate: true,
        checkedInAt: true,
        method: true,
        branch: { select: { name: true } },
        member: { select: { gym: { select: { name: true } } } },
      },
      ...toSkipTake(query),
    }),
    total: await db.checkIn.count({ where }),
  }));
  return {
    data: items.map((row) => ({
      id: row.id,
      memberId: row.memberId,
      gymName: row.member.gym.name,
      branchName: row.branch.name,
      visitDate: dateString(row.visitDate),
      checkedInAt: row.checkedInAt.toISOString(),
      method: row.method,
    })),
    meta: { page: query.page, pageSize: query.pageSize, total },
  };
}
