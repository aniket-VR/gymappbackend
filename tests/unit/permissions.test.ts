import { describe, expect, it } from 'vitest';
import {
  canManageRole,
  GYM_ROLES,
  hasPermission,
  PERMISSIONS,
} from '../../src/modules/roles/roles.permissions.js';

describe('role permissions', () => {
  it('gives OWNER every permission', () => {
    for (const permission of PERMISSIONS) expect(hasPermission('OWNER', permission)).toBe(true);
  });

  it('keeps gym identity changes owner-only', () => {
    expect(GYM_ROLES.filter((role) => hasPermission(role, 'gym:update'))).toEqual(['OWNER']);
  });

  it('lets only OWNER and MANAGER manage staff', () => {
    expect(GYM_ROLES.filter((role) => hasPermission(role, 'staff:manage'))).toEqual([
      'OWNER',
      'MANAGER',
    ]);
  });

  it('gives every role read access to the gym and its branches', () => {
    for (const role of GYM_ROLES) {
      expect(hasPermission(role, 'gym:read')).toBe(true);
      expect(hasPermission(role, 'branches:read')).toBe(true);
    }
  });

  it('shows platform invoices to OWNER and MANAGER; only OWNER asks for another tier', () => {
    expect(GYM_ROLES.filter((role) => hasPermission(role, 'billing:read'))).toEqual([
      'OWNER',
      'MANAGER',
    ]);
    expect(GYM_ROLES.filter((role) => hasPermission(role, 'billing:manage'))).toEqual(['OWNER']);
  });

  it('lets OWNER and MANAGER publish listings, and the desk work leads', () => {
    expect(GYM_ROLES.filter((role) => hasPermission(role, 'listings:manage'))).toEqual([
      'OWNER',
      'MANAGER',
    ]);
    for (const permission of ['leads:read', 'leads:manage'] as const) {
      expect(GYM_ROLES.filter((role) => hasPermission(role, permission))).toEqual([
        'OWNER',
        'MANAGER',
        'RECEPTIONIST',
      ]);
    }
    // Converting a lead creates a member: every role that works leads may also add members.
    for (const role of GYM_ROLES) {
      if (hasPermission(role, 'leads:manage'))
        expect(hasPermission(role, 'members:write')).toBe(true);
    }
  });

  it('keeps employment details (staff:hr) to OWNER and MANAGER', () => {
    expect(GYM_ROLES.filter((role) => hasPermission(role, 'staff:hr'))).toEqual([
      'OWNER',
      'MANAGER',
    ]);
  });

  it('lets every role read the trainer directory, but only OWNER/MANAGER manage it', () => {
    expect(GYM_ROLES.every((role) => hasPermission(role, 'trainers:read'))).toBe(true);
    expect(GYM_ROLES.filter((role) => hasPermission(role, 'trainers:manage'))).toEqual([
      'OWNER',
      'MANAGER',
    ]);
  });

  it('lets every role see membership plans, but only OWNER/MANAGER set them', () => {
    expect(GYM_ROLES.every((role) => hasPermission(role, 'plans:read'))).toBe(true);
    expect(GYM_ROLES.filter((role) => hasPermission(role, 'plans:manage'))).toEqual([
      'OWNER',
      'MANAGER',
    ]);
  });

  it('lets the front desk handle members and sales, but only OWNER/MANAGER cancel or discount freely', () => {
    for (const permission of [
      'members:read',
      'members:write',
      'subscriptions:write',
      'attendance:read',
      'attendance:write',
      'payments:read',
      'payments:collect',
    ] as const) {
      expect(GYM_ROLES.filter((role) => hasPermission(role, permission))).toEqual([
        'OWNER',
        'MANAGER',
        'RECEPTIONIST',
      ]);
    }
    for (const permission of [
      'subscriptions:cancel',
      'discounts:unlimited',
      'pt:manage',
      'attendance:manage',
      'payments:manage',
    ] as const) {
      expect(GYM_ROLES.filter((role) => hasPermission(role, permission))).toEqual([
        'OWNER',
        'MANAGER',
      ]);
    }
  });

  it('lets the front desk record petty expenses; only OWNER/MANAGER manage them and payroll', () => {
    for (const permission of ['expenses:read', 'expenses:write'] as const) {
      expect(GYM_ROLES.filter((role) => hasPermission(role, permission))).toEqual([
        'OWNER',
        'MANAGER',
        'RECEPTIONIST',
      ]);
    }
    for (const permission of [
      'expenses:manage',
      'payroll:manage',
      'notifications:manage',
      'reports:read',
    ] as const) {
      expect(GYM_ROLES.filter((role) => hasPermission(role, permission))).toEqual([
        'OWNER',
        'MANAGER',
      ]);
    }
  });

  it('TRAINER cannot see the staff list or attendance', () => {
    expect(hasPermission('TRAINER', 'staff:read')).toBe(false);
    expect(hasPermission('TRAINER', 'attendance:read')).toBe(false);
    expect(hasPermission('TRAINER', 'payments:read')).toBe(false);
    expect(hasPermission('TRAINER', 'expenses:read')).toBe(false);
    expect(hasPermission('TRAINER', 'reports:read')).toBe(false);
  });
});

describe('canManageRole', () => {
  it('OWNER may manage anyone, including other owners', () => {
    for (const role of GYM_ROLES) expect(canManageRole('OWNER', role)).toBe(true);
  });

  it('MANAGER may manage only roles below MANAGER', () => {
    expect(canManageRole('MANAGER', 'RECEPTIONIST')).toBe(true);
    expect(canManageRole('MANAGER', 'TRAINER')).toBe(true);
    expect(canManageRole('MANAGER', 'MANAGER')).toBe(false);
    expect(canManageRole('MANAGER', 'OWNER')).toBe(false);
  });

  it('roles without staff:manage cannot manage anyone', () => {
    for (const actor of ['RECEPTIONIST', 'TRAINER'] as const) {
      for (const role of GYM_ROLES) expect(canManageRole(actor, role)).toBe(false);
    }
  });
});
