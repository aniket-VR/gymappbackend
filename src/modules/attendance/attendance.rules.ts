import type { SubscriptionStatus } from '../subscriptions/subscriptions.rules.js';

// Pure check-in rules. No database access, so they are unit-tested directly.

/** Why a check-in is refused. Each is also the error code the API answers with. */
export const CHECK_IN_REFUSALS = [
  'MEMBER_ARCHIVED',
  'NO_MEMBERSHIP',
  'MEMBERSHIP_UPCOMING',
  'MEMBERSHIP_EXPIRED',
  'MEMBERSHIP_FROZEN',
  'BRANCH_NOT_INCLUDED',
  'SESSION_LIMIT_REACHED',
] as const;
export type CheckInRefusal = (typeof CHECK_IN_REFUSALS)[number];

/** Refusals OWNER/MANAGER can override. An archived member must be restored first. */
export const isOverridable = (reason: CheckInRefusal): boolean => reason !== 'MEMBER_ARCHIVED';

export const REFUSAL_MESSAGES: Record<CheckInRefusal, string> = {
  MEMBER_ARCHIVED: 'This member is archived',
  NO_MEMBERSHIP: 'This member has no membership',
  MEMBERSHIP_UPCOMING: "This member's membership has not started yet",
  MEMBERSHIP_EXPIRED: "This member's membership has expired",
  MEMBERSHIP_FROZEN: "This member's membership is frozen today",
  BRANCH_NOT_INCLUDED: "This member's plan does not include this branch",
  SESSION_LIMIT_REACHED: 'This member has used all the visits in their plan',
};

/** A non-cancelled subscription of the member, with its status today. */
export interface CheckInSubscription {
  id: string;
  status: SubscriptionStatus;
  /** Empty: every branch. */
  allowedBranchIds: string[];
  sessionLimit: number | null;
  /** Live check-ins already counted against it. */
  sessionsUsed: number;
}

export type CheckInDecision =
  | { allowed: true; subscriptionId: string }
  | {
      allowed: false;
      reason: CheckInRefusal;
      /** The subscription an override would count against (the running one), if any. */
      subscriptionId: string | null;
    };

/**
 * Whether a member may check in at `branchId` today. Only a running subscription (active, not
 * frozen) lets them in; subscriptions of one member never overlap, so there is at most one.
 */
export function checkInDecision(input: {
  memberArchived: boolean;
  branchId: string;
  subscriptions: CheckInSubscription[];
  /** Whether an earlier subscription has ended (EXPIRED rather than NO_MEMBERSHIP). */
  hasEndedSubscription: boolean;
}): CheckInDecision {
  if (input.memberArchived) {
    return { allowed: false, reason: 'MEMBER_ARCHIVED', subscriptionId: null };
  }
  const running = input.subscriptions.find((s) => s.status === 'ACTIVE' || s.status === 'FROZEN');
  if (!running) {
    const has = (status: SubscriptionStatus) =>
      input.subscriptions.some((s) => s.status === status);
    const reason = has('UPCOMING')
      ? 'MEMBERSHIP_UPCOMING'
      : input.hasEndedSubscription || has('EXPIRED')
        ? 'MEMBERSHIP_EXPIRED'
        : 'NO_MEMBERSHIP';
    return { allowed: false, reason, subscriptionId: null };
  }
  const refuse = (reason: CheckInRefusal): CheckInDecision => ({
    allowed: false,
    reason,
    subscriptionId: running.id,
  });
  if (running.status === 'FROZEN') return refuse('MEMBERSHIP_FROZEN');
  if (running.allowedBranchIds.length > 0 && !running.allowedBranchIds.includes(input.branchId)) {
    return refuse('BRANCH_NOT_INCLUDED');
  }
  if (running.sessionLimit !== null && running.sessionsUsed >= running.sessionLimit) {
    return refuse('SESSION_LIMIT_REACHED');
  }
  return { allowed: true, subscriptionId: running.id };
}
