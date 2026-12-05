import { withTenant, withUserContext } from '../../config/tenancy.js';
import { NotFoundError } from '../../utils/errors.js';
import { subscriptionInclude } from '../subscriptions/subscriptions.repository.js';
import { toMemberSubscriptionData } from '../subscriptions/subscriptions.types.js';
import type { MyMembership } from './my-memberships.types.js';

// The member app's view of the signed-in user's gym memberships, across every gym that linked
// them. Reads run with only the user in context, so Row-Level Security (the member_self_read
// policies) exposes nothing but this user's own member rows, subscriptions and freezes.

/** Subscriptions shown per gym, newest first. */
const SUBSCRIPTIONS_SHOWN = 20;

export async function listMyMemberships(userId: string): Promise<MyMembership[]> {
  const members = await withUserContext(userId, (db) =>
    db.member.findMany({
      where: { userId },
      include: {
        gym: { select: { id: true, name: true } },
        homeBranch: { select: { id: true, name: true } },
        subscriptions: {
          include: { branch: subscriptionInclude.branch, freezes: subscriptionInclude.freezes },
          orderBy: { startDate: 'desc' },
          take: SUBSCRIPTIONS_SHOWN,
        },
      },
      orderBy: { linkedAt: 'asc' },
    }),
  );
  return members.map((m) => ({
    memberId: m.id,
    memberNumber: m.memberNumber,
    fullName: m.fullName,
    status: m.status,
    gym: m.gym,
    homeBranch: m.homeBranch,
    subscriptions: m.subscriptions.map(toMemberSubscriptionData),
  }));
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
