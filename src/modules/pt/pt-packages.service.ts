import { type TenantDb, withTenant } from '../../config/tenancy.js';
import type { TenantContext } from '../../middlewares/requireGymPermission.js';
import { ConflictError, ForbiddenError, NotFoundError } from '../../utils/errors.js';
import { type PaginationMeta, toSkipTake } from '../../utils/pagination.js';
import * as repository from './pt-packages.repository.js';
import { type PtPackageData, toPtPackageData } from './pt-packages.types.js';
import {
  type CreatePtPackageBody,
  type ListPtPackagesQuery,
  MAX_ACTIVE_PT_PACKAGES_PER_GYM,
  type UpdatePtPackageBody,
} from './pt-packages.validation.js';

const packageNotFound = () => new NotFoundError('PT package not found', 'PT_PACKAGE_NOT_FOUND');

/** PT packages are sold gym-wide, so branch-restricted managers cannot change them. */
function assertGymWideAccess(tenant: TenantContext): void {
  if (tenant.branchIds !== null) {
    throw new ForbiddenError(
      'PT packages apply to every branch; ask a manager with access to all branches',
      'BRANCH_RESTRICTED',
    );
  }
}

async function assertNameFree(db: TenantDb, gymId: string, name: string, packageId?: string) {
  const clash = await repository.findPtPackageByName(db, gymId, name);
  if (clash && clash.id !== packageId) {
    throw new ConflictError(
      'This gym already has a PT package with that name',
      'PT_PACKAGE_NAME_TAKEN',
    );
  }
}

async function assertBelowActiveLimit(db: TenantDb, gymId: string): Promise<void> {
  if ((await repository.countActivePtPackagesLocked(db, gymId)) >= MAX_ACTIVE_PT_PACKAGES_PER_GYM) {
    throw new ForbiddenError(
      `A gym can have at most ${MAX_ACTIVE_PT_PACKAGES_PER_GYM} active PT packages. Archive one first.`,
      'PT_PACKAGE_LIMIT_REACHED',
    );
  }
}

export async function listPtPackages(
  tenant: TenantContext,
  query: ListPtPackagesQuery,
): Promise<{ data: PtPackageData[]; meta: PaginationMeta }> {
  const { items, total } = await withTenant(tenant, (db) =>
    repository.listPtPackages(db, tenant.gymId, { status: query.status, ...toSkipTake(query) }),
  );
  return {
    data: items.map(toPtPackageData),
    meta: { page: query.page, pageSize: query.pageSize, total },
  };
}

export async function getPtPackage(
  tenant: TenantContext,
  packageId: string,
): Promise<PtPackageData> {
  const pkg = await withTenant(tenant, (db) =>
    repository.findPtPackage(db, tenant.gymId, packageId),
  );
  if (!pkg) throw packageNotFound();
  return toPtPackageData(pkg);
}

export async function createPtPackage(
  tenant: TenantContext,
  input: CreatePtPackageBody,
): Promise<PtPackageData> {
  assertGymWideAccess(tenant);
  return withTenant(tenant, async (db) => {
    await assertBelowActiveLimit(db, tenant.gymId);
    await assertNameFree(db, tenant.gymId, input.name);
    const pkg = await repository.createPtPackage(db, {
      ...input,
      description: input.description ?? null,
      gymId: tenant.gymId,
    });
    return toPtPackageData(pkg);
  });
}

/** Edits apply to future sales only: sold PT credits keep their own sessions, dates and price. */
export async function updatePtPackage(
  tenant: TenantContext,
  packageId: string,
  input: UpdatePtPackageBody,
): Promise<PtPackageData> {
  assertGymWideAccess(tenant);
  return withTenant(tenant, async (db) => {
    const pkg = await repository.findPtPackage(db, tenant.gymId, packageId);
    if (!pkg) throw packageNotFound();
    if (input.name !== undefined) await assertNameFree(db, tenant.gymId, input.name, packageId);
    if (input.status === 'ACTIVE' && pkg.status !== 'ACTIVE') {
      await assertBelowActiveLimit(db, tenant.gymId);
    }
    return toPtPackageData(await repository.updatePtPackage(db, tenant.gymId, packageId, input));
  });
}
