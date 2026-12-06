import type { TenantDb } from '../../config/tenancy.js';
import type { MemberStatus, Prisma } from '../../generated/prisma/client.js';
import { addDays, dateString, fromCalendarDate } from '../../utils/dates.js';

// Tenant tables: require a TenantDb, and still filter by gymId explicitly.

/**
 * Subscriptions that may still be current: not cancelled and ending on or after `cutoff`.
 * The cutoff is two days before today in UTC, so it covers "today" in every time zone; the exact
 * status is then computed per subscription in its branch's time zone.
 */
export const currentCutoff = (now: Date = new Date()): Date =>
  fromCalendarDate(addDays(dateString(now), -2));

export const memberInclude = (cutoff: Date) =>
  ({
    assignedTrainer: { select: { id: true, user: { select: { fullName: true } } } },
    subscriptions: {
      where: { cancelledAt: null, endDate: { gte: cutoff } },
      orderBy: { startDate: 'asc' },
      include: {
        branch: { select: { timezone: true } },
        freezes: { select: { startDate: true, endDate: true } },
      },
    },
    _count: { select: { subscriptions: { where: { cancelledAt: null } } } },
  }) satisfies Prisma.MemberInclude;

export type MemberWithCurrent = Prisma.MemberGetPayload<{
  include: ReturnType<typeof memberInclude>;
}>;

export function findMember(db: TenantDb, gymId: string, memberId: string) {
  return db.member.findUnique({
    where: { gymId_id: { gymId, id: memberId } },
    include: memberInclude(currentCutoff()),
  });
}

/** Locks the member row for the rest of the transaction (serializes sales, freezes, links). */
export async function lockMember(db: TenantDb, gymId: string, memberId: string): Promise<boolean> {
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT id FROM members WHERE gym_id = ${gymId}::uuid AND id = ${memberId}::uuid FOR UPDATE`;
  return rows.length > 0;
}

export function findMemberByUser(db: TenantDb, gymId: string, userId: string) {
  return db.member.findFirst({ where: { gymId, userId }, select: { id: true } });
}

/** Search across name, email, phone (partial, case-insensitive) or exact member number. */
export function searchCondition(search: string): Prisma.MemberWhereInput {
  const or: Prisma.MemberWhereInput[] = [
    { fullName: { contains: search, mode: 'insensitive' } },
    { email: { contains: search, mode: 'insensitive' } },
    { phone: { contains: search.replace(/[\s-]/g, '') } },
  ];
  const number = /^#?(\d{1,9})$/.exec(search);
  if (number) or.push({ memberNumber: Number(number[1]) });
  return { OR: or };
}

export async function listMembers(
  db: TenantDb,
  gymId: string,
  filter: {
    status: MemberStatus;
    search?: string;
    homeBranchId?: string;
    /** Branch-restricted viewers: only members whose home branch is one of these. */
    visibleBranchIds: string[] | null;
    skip: number;
    take: number;
  },
): Promise<{ items: MemberWithCurrent[]; total: number }> {
  const conditions: Prisma.MemberWhereInput[] = [];
  if (filter.search) conditions.push(searchCondition(filter.search));
  if (filter.homeBranchId) conditions.push({ homeBranchId: filter.homeBranchId });
  if (filter.visibleBranchIds) conditions.push({ homeBranchId: { in: filter.visibleBranchIds } });
  const where: Prisma.MemberWhereInput = { gymId, status: filter.status, AND: conditions };
  // One after the other: a transaction's connection runs one query at a time.
  const items = await db.member.findMany({
    where,
    include: memberInclude(currentCutoff()),
    orderBy: [{ fullName: 'asc' }, { memberNumber: 'asc' }],
    skip: filter.skip,
    take: filter.take,
  });
  const total = await db.member.count({ where });
  return { items, total };
}

/** Next member number. Locks the gym row so concurrent registrations get distinct numbers. */
export async function nextMemberNumber(db: TenantDb, gymId: string): Promise<number> {
  await db.$queryRaw`SELECT id FROM gyms WHERE id = ${gymId}::uuid FOR UPDATE`;
  const { _max } = await db.member.aggregate({ where: { gymId }, _max: { memberNumber: true } });
  return (_max.memberNumber ?? 0) + 1;
}

/** Unassigns a trainer from all their members (staff access revoked, trainer profile removed). */
export async function clearAssignedTrainer(
  db: TenantDb,
  gymId: string,
  staffId: string,
): Promise<void> {
  await db.member.updateMany({
    where: { gymId, assignedTrainerStaffId: staffId },
    data: { assignedTrainerStaffId: null },
  });
}

export function createMember(db: TenantDb, data: Prisma.MemberUncheckedCreateInput) {
  return db.member.create({ data, select: { id: true } });
}

export function updateMember(
  db: TenantDb,
  gymId: string,
  memberId: string,
  data: Prisma.MemberUncheckedUpdateInput,
) {
  return db.member.update({ where: { gymId_id: { gymId, id: memberId } }, data });
}
