import { randomBytes } from 'node:crypto';
import { startTrial } from '../billing/billing.service.js';
import { createDefaultCategories } from '../expenses/expense-categories.repository.js';
import { prisma } from '../../config/database.js';
import { setTenantContext, withUserContext } from '../../config/tenancy.js';
import type { AuthContext } from '../../middlewares/authenticate.js';
import type { TenantContext } from '../../middlewares/requireGymPermission.js';
import { ConflictError, ForbiddenError, NotFoundError } from '../../utils/errors.js';
import { listStaffRolesForUser, createStaff } from '../staff/staff.repository.js';
import * as branchesRepository from './branches.repository.js';
import * as gymsRepository from './gyms.repository.js';
import {
  type BranchData,
  type GymData,
  type MyGymData,
  toBranchData,
  toGymData,
} from './gyms.types.js';
import type { CreateGymBody, UpdateGymBody } from './gyms.validation.js';

/**
 * Abuse guard: every new gym gets a free platform trial (Phase 12), so one account may not
 * create gyms without bound. Two concurrent requests can overshoot by one; that is acceptable
 * for an anti-spam limit. Each gym's own limits come from its platform tier.
 */
export const MAX_GYMS_PER_USER = 10;

const slugTaken = () => new ConflictError('This gym URL is already taken', 'SLUG_TAKEN');

/** "Iron Temple, Pune!" -> "iron-temple-pune-k3x9" (random suffix keeps generated slugs unique). */
function generateSlug(name: string): string {
  const base = name
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50)
    .replace(/-+$/g, '');
  const suffix = randomBytes(3).toString('hex').slice(0, 5);
  return base.length >= 2 ? `${base}-${suffix}` : `gym-${suffix}`;
}

async function pickSlug(requested: string | undefined, name: string): Promise<string> {
  if (requested) {
    if (await gymsRepository.findGymBySlug(requested)) throw slugTaken();
    return requested;
  }
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const slug = generateSlug(name);
    if (!(await gymsRepository.findGymBySlug(slug))) return slug;
  }
  throw new Error('Could not generate a unique gym slug');
}

/**
 * Creates a gym, its first branch, and makes the caller its OWNER, atomically. The gym row is
 * inserted first; tenant context for the new gym is then applied inside the same transaction so
 * the branch and staff rows pass Row-Level Security.
 */
export async function createGym(
  auth: AuthContext,
  input: CreateGymBody,
): Promise<{ gym: GymData; branch: BranchData; role: 'OWNER' }> {
  if (!auth.emailVerified) {
    throw new ForbiddenError(
      'Verify your email address before creating a gym',
      'EMAIL_NOT_VERIFIED',
    );
  }
  if ((await gymsRepository.countGymsCreatedBy(auth.userId)) >= MAX_GYMS_PER_USER) {
    throw new ForbiddenError(
      `You can create at most ${MAX_GYMS_PER_USER} gyms. Contact support for more.`,
      'GYM_LIMIT_REACHED',
    );
  }
  const slug = await pickSlug(input.slug, input.name);

  return prisma.$transaction(async (tx) => {
    const gym = await gymsRepository.createGym(
      {
        name: input.name,
        slug,
        email: input.email ?? null,
        phone: input.phone ?? null,
        createdById: auth.userId,
      },
      tx,
    );
    const db = await setTenantContext(tx, { gymId: gym.id, userId: auth.userId });
    const { addressLine2, phone, ...branch } = input.branch;
    const createdBranch = await branchesRepository.createBranch(db, {
      ...branch,
      addressLine2: addressLine2 ?? null,
      phone: phone ?? null,
      gymId: gym.id,
    });
    await createStaff(db, { gymId: gym.id, userId: auth.userId, role: 'OWNER', addedById: null });
    await createDefaultCategories(db, gym.id);
    await startTrial(db, gym.id);

    return { gym: toGymData(gym), branch: toBranchData(createdBranch), role: 'OWNER' as const };
  });
}

/** Every gym where the caller is active staff, with their role there. */
export async function listMyGyms(userId: string): Promise<MyGymData[]> {
  const rows = await withUserContext(userId, (db) => listStaffRolesForUser(db, userId));
  return rows.map((row) => ({
    gym: toGymData(row.gym),
    role: row.role,
    branchIds: row.branchAccess.length > 0 ? row.branchAccess.map((b) => b.branchId) : null,
  }));
}

export async function getGym(tenant: TenantContext): Promise<GymData> {
  const gym = await gymsRepository.findGymById(tenant.gymId);
  if (!gym) throw new NotFoundError('Gym not found', 'GYM_NOT_FOUND');
  return toGymData(gym);
}

export async function updateGym(tenant: TenantContext, input: UpdateGymBody): Promise<GymData> {
  if (input.slug) {
    const owner = await gymsRepository.findGymBySlug(input.slug);
    if (owner && owner.id !== tenant.gymId) throw slugTaken();
  }
  const gym = await gymsRepository.updateGym(tenant.gymId, {
    ...(input.name !== undefined ? { name: input.name } : {}),
    ...(input.slug !== undefined ? { slug: input.slug } : {}),
    ...(input.email !== undefined ? { email: input.email } : {}),
    ...(input.phone !== undefined ? { phone: input.phone } : {}),
    ...(input.legalName !== undefined ? { legalName: input.legalName } : {}),
    ...(input.gstin !== undefined ? { gstin: input.gstin } : {}),
    ...(input.receiptPrefix !== undefined ? { receiptPrefix: input.receiptPrefix } : {}),
    ...(input.pettyCashLimitPaise !== undefined
      ? { pettyCashLimitPaise: input.pettyCashLimitPaise }
      : {}),
  });
  return toGymData(gym);
}
