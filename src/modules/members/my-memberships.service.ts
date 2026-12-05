import { withTenant, withUserContext } from '../../config/tenancy.js';
import { dateString, todayIn } from '../../utils/dates.js';
import { NotFoundError } from '../../utils/errors.js';
import { creditStatus } from '../pt/pt.rules.js';
import { creditDates } from '../pt/pt-credits.types.js';
import { saleBalance } from '../payments/sale-balance.js';
import { subscriptionInclude } from '../subscriptions/subscriptions.repository.js';
import { toMemberSubscriptionData } from '../subscriptions/subscriptions.types.js';
import type { MyMembership, MyPtCredit } from './my-memberships.types.js';

// The member app's view of the signed-in user's gym memberships, across every gym that linked
// them. Reads run with only the user in context, so Row-Level Security (the member_self_read
// policies) exposes nothing but this user's own member rows, subscriptions and freezes.

/** Subscriptions and PT credits shown per gym, newest first. */
const SUBSCRIPTIONS_SHOWN = 20;
const PT_CREDITS_SHOWN = 20;

/**
 * Trainer names for the given staff ids of one gym. Staff rows are not visible to members, so
 * this reads them in that gym's context, limited to the trainers of the member's own credits.
 */
async function trainerNames(
  gymId: string,
  userId: string,
  staffIds: string[],
): Promise<Map<string, string>> {
  if (staffIds.length === 0) return new Map();
  const rows = await withTenant({ gymId, userId }, (db) =>
    db.gymStaff.findMany({
      where: { gymId, id: { in: staffIds } },
      select: { id: true, user: { select: { fullName: true } } },
    }),
  );
  return new Map(rows.map((r) => [r.id, r.user.fullName]));
}

export async function listMyMemberships(userId: string): Promise<MyMembership[]> {
  const members = await withUserContext(userId, (db) =>
    db.member.findMany({
      where: { userId },
      include: {
        gym: { select: { id: true, name: true } },
        homeBranch: { select: { id: true, name: true } },
        subscriptions: {
          include: {
            branch: subscriptionInclude.branch,
            freezes: subscriptionInclude.freezes,
            _count: subscriptionInclude._count,
          },
          orderBy: { startDate: 'desc' },
          take: SUBSCRIPTIONS_SHOWN,
        },
        ptCredits: {
          where: { cancelledAt: null },
          include: {
            branch: { select: { timezone: true } },
            subscription: {
              select: {
                startDate: true,
                endDate: true,
                cancelledAt: true,
                freezes: { select: { startDate: true, endDate: true } },
              },
            },
            sessions: {
              where: { voidedAt: null },
              select: { sessionDate: true },
              orderBy: { sessionDate: 'desc' },
            },
          },
          orderBy: { createdAt: 'desc' },
          take: PT_CREDITS_SHOWN,
        },
      },
      orderBy: { linkedAt: 'asc' },
    }),
  );
  return Promise.all(
    members.map(async (m) => {
      const names = await trainerNames(m.gymId, userId, [
        ...new Set(m.ptCredits.map((c) => c.trainerStaffId)),
      ]);
      const ptCredits: MyPtCredit[] = m.ptCredits.map((credit) => {
        const dates = creditDates(credit);
        return {
          id: credit.id,
          name: credit.name,
          source: credit.source,
          trainerName: names.get(credit.trainerStaffId) ?? '',
          status: creditStatus(
            { ...dates, sessionsTotal: credit.sessionsTotal, sessionsUsed: credit.sessionsUsed },
            todayIn(credit.branch.timezone),
          ),
          sessionsTotal: credit.sessionsTotal,
          sessionsUsed: credit.sessionsUsed,
          sessionsLeft: credit.sessionsTotal - credit.sessionsUsed,
          startDate: dates.startDate,
          endDate: dates.endDate,
          sessionDates: credit.sessions.map((s) => dateString(s.sessionDate)),
          totalPaise: credit.totalPaise,
          ...saleBalance({
            totalPaise: credit.totalPaise,
            amountPaidPaise: credit.amountPaidPaise,
            cancelled: dates.cancelled,
          }),
        };
      });
      return {
        memberId: m.id,
        memberNumber: m.memberNumber,
        fullName: m.fullName,
        status: m.status,
        gym: m.gym,
        homeBranch: m.homeBranch,
        subscriptions: m.subscriptions.map(toMemberSubscriptionData),
        ptCredits,
      };
    }),
  );
}

/** Removes the link between the user's account and a gym's member record (the record stays). */
export async function unlinkMyMembership(userId: string, memberId: string): Promise<void> {
  const member = await withUserContext(userId, (db) =>
    db.member.findFirst({ where: { id: memberId, userId }, select: { gymId: true } }),
  );
  if (!member) throw new NotFoundError('Membership not found', 'MEMBERSHIP_NOT_FOUND');
  // Writing needs the gym context (the self policies are read-only); the userId filter keeps the
  // update to this user's own row.
  await withTenant({ gymId: member.gymId, userId }, (db) =>
    db.member.updateMany({
      where: { gymId: member.gymId, id: memberId, userId },
      data: { userId: null, linkedAt: null },
    }),
  );
}
