import { type TenantDb, withTenant } from '../../config/tenancy.js';
import type { TenantContext } from '../../middlewares/requireGymPermission.js';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../utils/errors.js';
import { type PaginationMeta, toSkipTake } from '../../utils/pagination.js';
import { assertBranchesExist } from '../staff/staff.guards.js';
import * as plansRepository from './plans.repository.js';
import { type PlanData, toPlanData } from './plans.types.js';
import {
  type CreatePlanBody,
  type ListPlansQuery,
  MAX_ACTIVE_PLANS_PER_GYM,
  planTermsIssues,
  type UpdatePlanBody,
} from './plans.validation.js';

const planNotFound = () => new NotFoundError('Membership plan not found', 'PLAN_NOT_FOUND');
const nameTaken = () =>
  new ConflictError('This gym already has a plan with that name', 'PLAN_NAME_TAKEN');

/** A plan's branches: null means valid at every branch. */
const branchesOf = (plan: { branches: { branchId: string }[] }): string[] | null =>
  plan.branches.length > 0 ? plan.branches.map((b) => b.branchId) : null;

/** Branch-restricted staff see gym-wide plans and plans valid at one of their branches. */
function isPlanVisible(tenant: TenantContext, planBranches: string[] | null): boolean {
  if (tenant.branchIds === null || planBranches === null) return true;
  const allowed = tenant.branchIds;
  return planBranches.some((id) => allowed.includes(id));
}

/**
 * Branch-restricted managers may only create or change plans confined to their own branches;
 * gym-wide plans affect branches they do not run.
 */
function assertPlanBranchScope(tenant: TenantContext, planBranches: string[] | null): void {
  if (tenant.branchIds === null) return;
  const allowed = tenant.branchIds;
  if (planBranches === null || !planBranches.every((id) => allowed.includes(id))) {
    throw new ForbiddenError(
      'You can only manage plans limited to your own branches',
      'BRANCH_RESTRICTED',
    );
  }
}

async function assertNameFree(db: TenantDb, gymId: string, name: string, planId?: string) {
  const clash = await plansRepository.findPlanByName(db, gymId, name);
  if (clash && clash.id !== planId) throw nameTaken();
}

async function assertBelowActiveLimit(db: TenantDb, gymId: string): Promise<void> {
  await plansRepository.lockGymForPlanChange(db, gymId);
  if ((await plansRepository.countActivePlans(db, gymId)) >= MAX_ACTIVE_PLANS_PER_GYM) {
    throw new ForbiddenError(
      `A gym can have at most ${MAX_ACTIVE_PLANS_PER_GYM} active plans. Archive one first.`,
      'PLAN_LIMIT_REACHED',
    );
  }
}

async function reload(db: TenantDb, gymId: string, planId: string): Promise<PlanData> {
  const plan = await plansRepository.findPlan(db, gymId, planId);
  if (!plan) throw planNotFound();
  return toPlanData(plan);
}

// ----- Use cases ------------------------------------------------------------------------------

export async function listPlans(
  tenant: TenantContext,
  query: ListPlansQuery,
): Promise<{ data: PlanData[]; meta: PaginationMeta }> {
  const { items, total } = await withTenant(tenant, (db) =>
    plansRepository.listPlans(db, tenant.gymId, {
      status: query.status,
      branchId: query.branchId,
      visibleBranchIds: tenant.branchIds,
      ...toSkipTake(query),
    }),
  );
  return {
    data: items.map(toPlanData),
    meta: { page: query.page, pageSize: query.pageSize, total },
  };
}

export async function getPlan(tenant: TenantContext, planId: string): Promise<PlanData> {
  const plan = await withTenant(tenant, (db) => plansRepository.findPlan(db, tenant.gymId, planId));
  if (!plan || !isPlanVisible(tenant, branchesOf(plan))) throw planNotFound();
  return toPlanData(plan);
}

export async function createPlan(tenant: TenantContext, input: CreatePlanBody): Promise<PlanData> {
  assertPlanBranchScope(tenant, input.branchIds);
  return withTenant(tenant, async (db) => {
    await assertBelowActiveLimit(db, tenant.gymId);
    await assertNameFree(db, tenant.gymId, input.name);
    await assertBranchesExist(db, tenant.gymId, input.branchIds);

    const { branchIds, description, ...terms } = input;
    const { id } = await plansRepository.createPlan(db, {
      ...terms,
      description: description ?? null,
      gymId: tenant.gymId,
    });
    await plansRepository.setPlanBranches(db, tenant.gymId, id, branchIds);
    return reload(db, tenant.gymId, id);
  });
}

/**
 * Edits apply to future sales only: subscriptions copy the plan's terms when sold (Phase 6).
 * Archiving (status ARCHIVED) stops sales; restoring counts against the active-plan limit.
 */
export async function updatePlan(
  tenant: TenantContext,
  planId: string,
  input: UpdatePlanBody,
): Promise<PlanData> {
  return withTenant(tenant, async (db) => {
    const plan = await plansRepository.findPlan(db, tenant.gymId, planId);
    const currentBranches = plan ? branchesOf(plan) : null;
    if (!plan || !isPlanVisible(tenant, currentBranches)) throw planNotFound();
    assertPlanBranchScope(tenant, currentBranches);

    const { branchIds, ...fields } = input;
    if (branchIds !== undefined) {
      assertPlanBranchScope(tenant, branchIds);
      await assertBranchesExist(db, tenant.gymId, branchIds);
    }

    // Cross-field rules apply to the plan as it will be after this change.
    const issues = planTermsIssues({
      durationValue: fields.durationValue ?? plan.durationValue,
      durationUnit: fields.durationUnit ?? plan.durationUnit,
      freezeDaysAllowed: fields.freezeDaysAllowed ?? plan.freezeDaysAllowed,
      freezeCountAllowed: fields.freezeCountAllowed ?? plan.freezeCountAllowed,
    });
    if (issues.length > 0) {
      throw new ValidationError(issues.map((issue) => ({ location: 'body', ...issue })));
    }

    if (fields.name !== undefined) await assertNameFree(db, tenant.gymId, fields.name, planId);
    if (fields.status === 'ACTIVE' && plan.status !== 'ACTIVE') {
      await assertBelowActiveLimit(db, tenant.gymId);
    }

    await plansRepository.updatePlan(db, tenant.gymId, planId, fields);
    if (branchIds !== undefined) {
      await plansRepository.setPlanBranches(db, tenant.gymId, planId, branchIds);
    }
    return reload(db, tenant.gymId, planId);
  });
}
