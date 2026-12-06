import type { TenantDb } from '../../config/tenancy.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { type CalendarDate, fromCalendarDate } from '../../utils/dates.js';

// Tenant tables: require a TenantDb, and still filter by gymId explicitly.

export const checkInInclude = {
  member: { select: { fullName: true, memberNumber: true, homeBranchId: true } },
  branch: { select: { name: true } },
  subscription: { select: { planName: true } },
  recordedBy: { select: { fullName: true } },
} satisfies Prisma.CheckInInclude;

export type CheckInWithDetails = Prisma.CheckInGetPayload<{ include: typeof checkInInclude }>;

export function findCheckIn(db: TenantDb, gymId: string, checkInId: string) {
  return db.checkIn.findUnique({
    where: { gymId_id: { gymId, id: checkInId } },
    include: checkInInclude,
  });
}

/** The member's live check-in on `visitDate`, if any (at most one: exclusion constraint). */
export function findLiveCheckInOn(
  db: TenantDb,
  gymId: string,
  memberId: string,
  visitDate: CalendarDate,
) {
  return db.checkIn.findFirst({
    where: { gymId, memberId, visitDate: fromCalendarDate(visitDate), voidedAt: null },
    include: checkInInclude,
  });
}

/**
 * The member's non-cancelled subscriptions that may still matter on `today` (ending yesterday
 * or later, to tell EXPIRED from NONE), with what the check-in rules need.
 */
export function subscriptionsForCheckIn(
  db: TenantDb,
  gymId: string,
  memberId: string,
  sinceDate: CalendarDate,
) {
  return db.memberSubscription.findMany({
    where: { gymId, memberId, cancelledAt: null, endDate: { gte: fromCalendarDate(sinceDate) } },
    orderBy: { startDate: 'asc' },
    select: {
      id: true,
      planName: true,
      startDate: true,
      endDate: true,
      allowedBranchIds: true,
      sessionLimit: true,
      freezes: { select: { startDate: true, endDate: true } },
      _count: { select: { checkIns: { where: { voidedAt: null } } } },
    },
  });
}

export type CheckInSubscriptionRow = Awaited<ReturnType<typeof subscriptionsForCheckIn>>[number];

/** Whether the member had any (non-cancelled) subscription that ended before `date`. */
export async function hasEndedSubscription(
  db: TenantDb,
  gymId: string,
  memberId: string,
  date: CalendarDate,
): Promise<boolean> {
  const count = await db.memberSubscription.count({
    where: { gymId, memberId, cancelledAt: null, endDate: { lt: fromCalendarDate(date) } },
    take: 1,
  });
  return count > 0;
}

/** The user's own member record at the gym (one per account per gym), for self check-in. */
export function findMemberOfUser(db: TenantDb, gymId: string, userId: string) {
  return db.member.findFirst({ where: { gymId, userId }, select: { id: true, status: true } });
}

export function createCheckIn(db: TenantDb, data: Prisma.CheckInUncheckedCreateInput) {
  return db.checkIn.create({ data, include: checkInInclude });
}

export async function listCheckIns(
  db: TenantDb,
  where: Prisma.CheckInWhereInput & { gymId: string },
  page: { skip: number; take: number },
): Promise<{ items: CheckInWithDetails[]; total: number }> {
  // One after the other: a transaction's connection runs one query at a time.
  const items = await db.checkIn.findMany({
    where,
    include: checkInInclude,
    orderBy: [{ checkedInAt: 'desc' }, { id: 'desc' }],
    ...page,
  });
  const total = await db.checkIn.count({ where });
  return { items, total };
}

/** Voids a live check-in. False when it was already voided (or does not exist). */
export async function voidCheckIn(
  db: TenantDb,
  gymId: string,
  checkInId: string,
  data: { voidedById: string; voidReason: string },
): Promise<boolean> {
  const { count } = await db.checkIn.updateMany({
    where: { gymId, id: checkInId, voidedAt: null },
    data: { ...data, voidedAt: new Date() },
  });
  return count === 1;
}
