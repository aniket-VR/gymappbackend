import type { Request, RequestHandler } from 'express';
import { withTenant } from '../config/tenancy.js';
import type { GymRole, PlatformFeature } from '../generated/prisma/client.js';
import {
  assertFeature,
  type Entitlement,
  loadEntitlement,
  readOnlyError,
} from '../modules/billing/billing.entitlement.js';
import { hasPermission, type Permission } from '../modules/roles/roles.permissions.js';
import { findStaffAccess } from '../modules/staff/staff.repository.js';
import { ForbiddenError, NotFoundError } from '../utils/errors.js';
import { getAuth } from './authenticate.js';

/** The caller's verified relationship to the gym named in the URL. */
export interface TenantContext {
  gymId: string;
  userId: string;
  staffId: string;
  role: GymRole;
  /** Branches the caller may act on; null means every branch of the gym. */
  branchIds: string[] | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Same answer for "no such gym" and "not your gym", so outsiders cannot probe gym ids. */
const gymNotFound = () => new NotFoundError('Gym not found', 'GYM_NOT_FOUND');

/** Methods that never change data: always allowed on a read-only gym. */
const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export interface GymPermissionOptions {
  /**
   * Also allow this write while the gym is read-only (its platform subscription lapsed): only
   * for what the gym needs to get out of that state or to stay safe (billing, revoking staff).
   */
  allowWhenReadOnly?: boolean;
}

/**
 * Central tenant authorization. The `:gymId` in the URL only SELECTS a gym; access comes from
 * the caller's active staff row in the database, looked up on every request. Must run after
 * `authenticate`. On success sets `req.tenant` (read it with getTenant) and `req.entitlement`
 * (the gym's platform subscription; read it with getEntitlement). Writes to a read-only gym are
 * refused with 402 SUBSCRIPTION_READ_ONLY.
 */
export function requireGymPermission(
  permission: Permission,
  options: GymPermissionOptions = {},
): RequestHandler {
  return async (req, _res, next) => {
    const { userId } = getAuth(req);
    const gymId = req.params['gymId'];
    if (typeof gymId !== 'string' || !UUID.test(gymId)) throw gymNotFound();

    const { access, entitlement } = await withTenant({ gymId, userId }, async (db) => {
      const found = await findStaffAccess(db, gymId, userId);
      // The entitlement is only loaded for callers who belong to the gym.
      if (!found || found.status !== 'ACTIVE') return { access: null, entitlement: null };
      return { access: found, entitlement: await loadEntitlement(db, gymId) };
    });
    if (!access || !entitlement) throw gymNotFound();
    if (access.gym.status !== 'ACTIVE') {
      throw new ForbiddenError('This gym is suspended', 'GYM_SUSPENDED');
    }
    if (!hasPermission(access.role, permission)) {
      throw new ForbiddenError(`Your role (${access.role}) cannot do this`, 'INSUFFICIENT_ROLE');
    }
    if (entitlement.readOnly && !READ_METHODS.has(req.method) && !options.allowWhenReadOnly) {
      throw readOnlyError();
    }
    req.entitlement = entitlement;

    req.tenant = {
      gymId,
      userId,
      staffId: access.id,
      role: access.role,
      branchIds: access.branchAccess.length > 0 ? access.branchAccess.map((b) => b.branchId) : null,
    };
    next();
  };
}

/** Returns the tenant context. Only call it in handlers behind requireGymPermission. */
export function getTenant(req: Request): TenantContext {
  if (!req.tenant) {
    throw new Error('getTenant() called on a route that is not behind requireGymPermission');
  }
  return req.tenant;
}

/** The gym's platform entitlement. Only call it in handlers behind requireGymPermission. */
export function getEntitlement(req: Request): Entitlement {
  if (!req.entitlement) {
    throw new Error('getEntitlement() called on a route that is not behind requireGymPermission');
  }
  return req.entitlement;
}

/** Refuses the request unless the gym's tier includes `feature` (403 FEATURE_NOT_IN_PLAN). */
export function requirePlanFeature(feature: PlatformFeature): RequestHandler {
  return (req, _res, next) => {
    assertFeature(getEntitlement(req), feature);
    next();
  };
}

/** Whether the caller may act on a branch (unrestricted staff may act on all of them). */
export function canAccessBranch(tenant: TenantContext, branchId: string): boolean {
  return tenant.branchIds === null || tenant.branchIds.includes(branchId);
}
