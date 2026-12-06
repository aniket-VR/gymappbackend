import type { TenantDb } from '../../config/tenancy.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { dateString } from '../../utils/dates.js';
import type { DateRange } from './subscriptions.rules.js';

// Tenant tables: require a TenantDb, and still filter by gymId explicitly.

export const subscriptionInclude = {
  branch: { select: { name: true, timezone: true } },
  freezes: { orderBy: { startDate: 'asc' } },
  member: { select: { homeBranchId: true } },
  /** Live check-ins counted against the session limit (Phase 7). */
  _count: { select: { checkIns: { where: { voidedAt: null } } } },
} satisfies Prisma.MemberSubscriptionInclude;

export type SubscriptionWithDetails = Prisma.MemberSubscriptionGetPayload<{
  include: typeof subscriptionInclude;
}>;

export function findSubscription(db: TenantDb, gymId: string, subscriptionId: string) {
  return db.memberSubscription.findUnique({
    where: { gymId_id: { gymId, id: subscriptionId } },
    include: subscriptionInclude,
  });
}

export async function listMemberSubscriptions(
  db: TenantDb,
  gymId: string,
  memberId: string,
  page: { skip: number; take: number },
): Promise<{ items: SubscriptionWithDetails[]; total: number }> {
  const where = { gymId, memberId };
  // One after the other: a transaction's connection runs one query at a time.
  const items = await db.memberSubscription.findMany({
    where,
    include: subscriptionInclude,
    orderBy: [{ startDate: 'desc' }, { createdAt: 'desc' }],
    ...page,
  });
  const total = await db.memberSubscription.count({ where });
  return { items, total };
}

/** The member's subscriptions that are not cancelled, as date ranges, oldest first. */
export async function liveSubscriptionsOf(
  db: TenantDb,
  gymId: string,
  memberId: string,
): Promise<(DateRange & { id: string })[]> {
  const rows = await db.memberSubscription.findMany({
    where: { gymId, memberId, cancelledAt: null },
    select: { id: true, startDate: true, endDate: true },
    orderBy: { startDate: 'asc' },
  });
  return rows.map((r) => ({
    id: r.id,
    startDate: dateString(r.startDate),
    endDate: dateString(r.endDate),
  }));
}

export function createSubscription(
  db: TenantDb,
  data: Omit<Prisma.MemberSubscriptionUncheckedCreateInput, 'id' | 'freezes'>,
) {
  return db.memberSubscription.create({ data, select: { id: true } });
}

export function updateSubscription(
  db: TenantDb,
  gymId: string,
  subscriptionId: string,
  data: Prisma.MemberSubscriptionUncheckedUpdateInput,
) {
  return db.memberSubscription.update({ where: { gymId_id: { gymId, id: subscriptionId } }, data });
}

/**
 * Moves whole subscriptions by `days` (start, base end and end), one at a time in the given
 * order. Callers order them so no intermediate state overlaps (the exclusion constraint checks
 * every row immediately).
 */
export async function shiftSubscriptions(
  db: TenantDb,
  gymId: string,
  subscriptionIds: string[],
  days: number,
): Promise<void> {
  for (const id of subscriptionIds) {
    await db.$executeRaw`
      UPDATE member_subscriptions
         SET start_date = start_date + ${days}::int,
             base_end_date = base_end_date + ${days}::int,
             end_date = end_date + ${days}::int,
             updated_at = now()
       WHERE gym_id = ${gymId}::uuid AND id = ${id}::uuid`;
  }
}

/** Moves the subscription's effective end date by `days` (positive or negative). */
export async function extendSubscription(
  db: TenantDb,
  gymId: string,
  subscriptionId: string,
  days: number,
): Promise<void> {
  await db.$executeRaw`
    UPDATE member_subscriptions
       SET end_date = end_date + ${days}::int, updated_at = now()
     WHERE gym_id = ${gymId}::uuid AND id = ${subscriptionId}::uuid`;
}

export function createFreeze(db: TenantDb, data: Prisma.SubscriptionFreezeUncheckedCreateInput) {
  return db.subscriptionFreeze.create({ data });
}

export function shortenFreeze(db: TenantDb, gymId: string, freezeId: string, endDate: Date) {
  return db.subscriptionFreeze.updateMany({ where: { gymId, id: freezeId }, data: { endDate } });
}

export function deleteFreeze(db: TenantDb, gymId: string, freezeId: string) {
  return db.subscriptionFreeze.deleteMany({ where: { gymId, id: freezeId } });
}
