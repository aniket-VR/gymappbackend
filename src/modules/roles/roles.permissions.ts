import type { GymRole } from '../../generated/prisma/client.js';

/**
 * Every gym-scoped permission. Routes ask for one with requireGymPermission(...). Later phases
 * add their own (e.g. 'members:write', 'payments:collect') here, next to the code that uses them.
 */
export const PERMISSIONS = [
  'gym:read',
  'gym:update',
  'branches:read',
  'branches:write',
  'staff:read',
  'staff:manage',
  // Employment details (job title, emergency contact, notes): personal data.
  'staff:hr',
  'trainers:read',
  // Create, edit and remove any trainer profile. Trainers may always edit their own bio.
  'trainers:manage',
  // Membership plans: everyone at the desk needs to see what is on sale; pricing is managers'.
  'plans:read',
  'plans:manage',
  // Member records (personal data). Trainers get access to their own clients in Phase 6b.
  'members:read',
  'members:write',
  // Sell (and renew) subscriptions, freeze and unfreeze them.
  'subscriptions:write',
  'subscriptions:cancel',
  // Discounts above MAX_DISCOUNT_BPS_WITHOUT_APPROVAL of the amount.
  'discounts:unlimited',
  // Log PT sessions for any trainer and void sessions. Anyone may log sessions they delivered.
  'pt:manage',
  // Attendance: see check-ins; check members in at the desk (and show the branch's QR code).
  'attendance:read',
  'attendance:write',
  // Let in a member the check-in rules refused (with a reason), and void check-ins.
  'attendance:manage',
  // Payments: see payments and dues; record payments against sales.
  'payments:read',
  'payments:collect',
  // Record refunds and void payments entered by mistake.
  'payments:manage',
  // Expenses: RECEPTIONIST records petty cash (up to the gym's limit) and sees only their own.
  'expenses:read',
  'expenses:write',
  // Any amount, categories, voids, all expenses.
  'expenses:manage',
  // Salaries and PT commission: pay settings, payroll, payouts. Never for oneself (except OWNER).
  'payroll:manage',
  'notifications:manage',
  // Reports (dashboard, finances, memberships, attendance, trainers), within the caller's
  // branches. Figures that include salaries also need payroll:manage.
  'reports:read',
  // The gym's GymConnect subscription: invoices and the tiers on offer (billing:read); asking
  // for another tier (billing:manage, owners only). Status and limits need only gym:read.
  'billing:read',
  'billing:manage',
  // The branch's public discovery listing (profile, hours, featured plans; publish).
  'listings:manage',
  // Enquiries and trial requests from the public: see them; work them (status, convert).
  'leads:read',
  'leads:manage',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export const GYM_ROLES = [
  'OWNER',
  'MANAGER',
  'RECEPTIONIST',
  'TRAINER',
] as const satisfies readonly GymRole[];

const ROLE_PERMISSIONS: Record<GymRole, readonly Permission[]> = {
  OWNER: PERMISSIONS,
  // Runs the gym day to day; cannot change the gym's identity (name, slug) or manage owners.
  MANAGER: [
    'gym:read',
    'branches:read',
    'branches:write',
    'staff:read',
    'staff:manage',
    'staff:hr',
    'trainers:read',
    'trainers:manage',
    'plans:read',
    'plans:manage',
    'members:read',
    'members:write',
    'subscriptions:write',
    'subscriptions:cancel',
    'discounts:unlimited',
    'pt:manage',
    'attendance:read',
    'attendance:write',
    'attendance:manage',
    'payments:read',
    'payments:collect',
    'payments:manage',
    'expenses:read',
    'expenses:write',
    'expenses:manage',
    'payroll:manage',
    'notifications:manage',
    'reports:read',
    'billing:read',
    'listings:manage',
    'leads:read',
    'leads:manage',
  ],
  // Front desk: registers members and sells plans (discounts capped), cannot cancel sales.
  RECEPTIONIST: [
    'gym:read',
    'branches:read',
    'staff:read',
    'trainers:read',
    'plans:read',
    'members:read',
    'members:write',
    'subscriptions:write',
    'attendance:read',
    'attendance:write',
    'payments:read',
    'payments:collect',
    'expenses:read',
    'expenses:write',
    'leads:read',
    'leads:manage',
  ],
  TRAINER: ['gym:read', 'branches:read', 'trainers:read', 'plans:read'],
};

/**
 * Seniority for staff management: you can only add, change or revoke staff whose role ranks
 * strictly below yours, and only grant such roles. OWNER is the exception and may manage
 * anyone, including other owners.
 */
const ROLE_RANK: Record<GymRole, number> = { OWNER: 3, MANAGER: 2, RECEPTIONIST: 1, TRAINER: 1 };

export function permissionsOf(role: GymRole): readonly Permission[] {
  return ROLE_PERMISSIONS[role];
}

export function hasPermission(role: GymRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

export function rankOf(role: GymRole): number {
  return ROLE_RANK[role];
}

/** Whether a staff member with `actor` role may manage (or grant) the `target` role. */
export function canManageRole(actor: GymRole, target: GymRole): boolean {
  if (!hasPermission(actor, 'staff:manage')) return false;
  return actor === 'OWNER' || ROLE_RANK[target] < ROLE_RANK[actor];
}
