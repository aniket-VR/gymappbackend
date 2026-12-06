import { withTenant } from '../../config/tenancy.js';
import { canAccessBranch, type TenantContext } from '../../middlewares/requireGymPermission.js';
import { ConflictError, ForbiddenError, NotFoundError } from '../../utils/errors.js';
import { assertWithinLimit } from '../billing/billing.entitlement.js';
import { countActiveBranches } from '../billing/billing.repository.js';
import * as branchesRepository from './branches.repository.js';
import { type BranchData, toBranchData } from './gyms.types.js';
import type {
  CreateBranchBody,
  ListBranchesQuery,
  UpdateBranchBody,
} from './branches.validation.js';

const branchNotFound = () => new NotFoundError('Branch not found', 'BRANCH_NOT_FOUND');
const nameTaken = () =>
  new ConflictError('This gym already has a branch with that name', 'BRANCH_NAME_TAKEN');

/** Branch-restricted staff only see their own branches. */
export async function listBranches(
  tenant: TenantContext,
  query: ListBranchesQuery,
): Promise<BranchData[]> {
  const branches = await withTenant(tenant, (db) =>
    branchesRepository.listBranches(db, tenant.gymId, {
      onlyIds: tenant.branchIds,
      includeInactive: query.includeInactive,
    }),
  );
  return branches.map(toBranchData);
}

export async function getBranch(tenant: TenantContext, branchId: string): Promise<BranchData> {
  if (!canAccessBranch(tenant, branchId)) throw branchNotFound();
  const branch = await withTenant(tenant, (db) =>
    branchesRepository.findBranch(db, tenant.gymId, branchId),
  );
  if (!branch) throw branchNotFound();
  return toBranchData(branch);
}

export async function createBranch(
  tenant: TenantContext,
  input: CreateBranchBody,
): Promise<BranchData> {
  // A manager limited to some branches cannot widen their own reach by creating new ones.
  if (tenant.branchIds !== null) {
    throw new ForbiddenError(
      'Staff limited to specific branches cannot add branches',
      'BRANCH_RESTRICTED',
    );
  }
  const branch = await withTenant(tenant, async (db) => {
    if (await branchesRepository.findBranchByName(db, tenant.gymId, input.name)) throw nameTaken();
    await assertWithinLimit(db, tenant.gymId, 'branches', () =>
      countActiveBranches(db, tenant.gymId),
    );
    const { addressLine2, phone, ...rest } = input;
    return branchesRepository.createBranch(db, {
      ...rest,
      addressLine2: addressLine2 ?? null,
      phone: phone ?? null,
      gymId: tenant.gymId,
    });
  });
  return toBranchData(branch);
}

export async function updateBranch(
  tenant: TenantContext,
  branchId: string,
  input: UpdateBranchBody,
): Promise<BranchData> {
  if (!canAccessBranch(tenant, branchId)) throw branchNotFound();
  const branch = await withTenant(tenant, async (db) => {
    const current = await branchesRepository.findBranch(db, tenant.gymId, branchId);
    if (!current) throw branchNotFound();
    // Re-opening a branch counts against the platform tier's branch limit again.
    if (input.isActive === true && !current.isActive) {
      await assertWithinLimit(db, tenant.gymId, 'branches', () =>
        countActiveBranches(db, tenant.gymId),
      );
    }
    if (input.name) {
      const clash = await branchesRepository.findBranchByName(db, tenant.gymId, input.name);
      if (clash && clash.id !== branchId) throw nameTaken();
    }
    return branchesRepository.updateBranch(db, tenant.gymId, branchId, input);
  });
  return toBranchData(branch);
}
