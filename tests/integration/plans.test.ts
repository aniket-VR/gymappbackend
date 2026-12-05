import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { disconnectDatabase } from '../../src/config/database.js';
import { MAX_ACTIVE_PLANS_PER_GYM } from '../../src/modules/plans/plans.validation.js';
import { captureEmails, dataOf, errorOf } from '../setup/auth-helpers.js';
import { databaseReachable, resetDatabase } from '../setup/db.js';
import { addBranch, addStaff, createGym, createUser, type TestUser } from '../setup/gym-helpers.js';

const app = createApp();

interface PlanBody {
  id: string;
  name: string;
  status: string;
  branchIds: string[] | null;
}
interface PlanList {
  data: PlanBody[];
  meta: { total: number };
}

const planInput = (name = 'Quarterly Unlimited', extra: Record<string, unknown> = {}) => ({
  name,
  durationValue: 3,
  durationUnit: 'MONTH',
  pricePaise: 499900,
  ...extra,
});

describe.skipIf(!databaseReachable)('membership plans (real PostgreSQL)', () => {
  let owner: TestUser;
  let gymId: string;
  let mainBranch: string;

  const plansUrl = (query = '') => `/api/v1/gyms/${gymId}/plans${query}`;
  const planUrl = (planId: string) => `/api/v1/gyms/${gymId}/plans/${planId}`;

  async function createPlan(actor: TestUser, body: Record<string, unknown>) {
    return request(app).post(plansUrl()).set('Authorization', actor.auth).send(body);
  }

  beforeEach(async () => {
    await resetDatabase();
    captureEmails();
    owner = await createUser(app);
    ({ gymId, branchId: mainBranch } = await createGym(app, owner));
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await disconnectDatabase();
  });

  it('creates a plan with defaults and a GST breakdown', async () => {
    const res = await createPlan(
      owner,
      planInput('Gold', {
        description: '  All access  ',
        admissionFeePaise: 118000,
        gstRateBps: 1800,
        sessionLimit: 36,
        ptSessionsIncluded: 4,
        freezeDaysAllowed: 15,
        freezeCountAllowed: 2,
      }),
    );
    expect(res.status).toBe(201);
    expect(dataOf(res)).toMatchObject({
      name: 'Gold',
      description: 'All access',
      status: 'ACTIVE',
      durationValue: 3,
      durationUnit: 'MONTH',
      pricePaise: 499900,
      admissionFeePaise: 118000,
      gstRateBps: 1800,
      taxBreakdown: {
        price: { basePaise: 423644, gstPaise: 76256 },
        admissionFee: { basePaise: 100000, gstPaise: 18000 },
      },
      sessionLimit: 36,
      ptSessionsIncluded: 4,
      freezeDaysAllowed: 15,
      freezeCountAllowed: 2,
      branchIds: null,
      sortOrder: 0,
    });

    const minimal = await createPlan(
      owner,
      planInput('Day pass', { durationValue: 1, durationUnit: 'DAY' }),
    );
    expect(dataOf(minimal)).toMatchObject({
      admissionFeePaise: 0,
      gstRateBps: 0,
      sessionLimit: null,
      freezeDaysAllowed: 0,
      taxBreakdown: { price: { basePaise: 499900, gstPaise: 0 } },
    });
  });

  it('keeps plan names unique per gym, ignoring case, archived plans included', async () => {
    expect((await createPlan(owner, planInput('Gold'))).status).toBe(201);
    const dup = await createPlan(owner, planInput('  gOLD '));
    expect(dup.status).toBe(409);
    expect(errorOf(dup).code).toBe('PLAN_NAME_TAKEN');

    // Another gym may use the same name.
    const other = await createUser(app);
    const otherGym = await createGym(app, other, 'Other Gym');
    const res = await request(app)
      .post(`/api/v1/gyms/${otherGym.gymId}/plans`)
      .set('Authorization', other.auth)
      .send(planInput('Gold'));
    expect(res.status).toBe(201);
  });

  it('rejects malformed or inconsistent plans', async () => {
    for (const body of [
      planInput('A', { durationValue: 121 }), // > 120 months
      planInput('A', { durationValue: 0 }),
      planInput('A', { durationUnit: 'WEEK' }),
      planInput('A', { pricePaise: -1 }),
      planInput('A', { pricePaise: 4999.5 }), // paise are integers
      planInput('A', { pricePaise: '499900' }),
      planInput('A', { gstRateBps: 4001 }),
      planInput('A', { sessionLimit: 0 }),
      planInput('A', { freezeDaysAllowed: 10 }), // without freezeCountAllowed
      planInput('A', { freezeDaysAllowed: 2, freezeCountAllowed: 3 }),
      planInput('A', { branchIds: [] }),
      planInput('   '),
      planInput('A', { gymId }), // unknown field
    ]) {
      const res = await createPlan(owner, body);
      expect({ body, status: res.status }).toEqual({ body, status: 400 });
    }
  });

  it('validates PATCH against the plan as it will be after the change', async () => {
    const plan = dataOf(
      await createPlan(owner, planInput('Annual', { durationValue: 365, durationUnit: 'DAY' })),
    ) as unknown as PlanBody;
    const res = await request(app)
      .patch(planUrl(plan.id))
      .set('Authorization', owner.auth)
      .send({ durationUnit: 'MONTH' }); // 365 months
    expect(res.status).toBe(400);
    expect(errorOf(res).code).toBe('VALIDATION_ERROR');

    const freeze = await request(app)
      .patch(planUrl(plan.id))
      .set('Authorization', owner.auth)
      .send({ freezeDaysAllowed: 10 });
    expect(freeze.status).toBe(400);

    const ok = await request(app)
      .patch(planUrl(plan.id))
      .set('Authorization', owner.auth)
      .send({ durationValue: 12, durationUnit: 'MONTH', pricePaise: 1499900, description: null });
    expect(ok.status).toBe(200);
    expect(dataOf(ok)).toMatchObject({
      durationValue: 12,
      durationUnit: 'MONTH',
      description: null,
    });
  });

  it('archives and restores plans instead of deleting them', async () => {
    const plan = dataOf(await createPlan(owner, planInput('Gold'))) as unknown as PlanBody;
    const archived = await request(app)
      .patch(planUrl(plan.id))
      .set('Authorization', owner.auth)
      .send({ status: 'ARCHIVED' });
    expect(dataOf(archived)).toMatchObject({ status: 'ARCHIVED' });

    const active = await request(app).get(plansUrl()).set('Authorization', owner.auth);
    expect((active.body as PlanList).meta.total).toBe(0);
    const retired = await request(app)
      .get(plansUrl('?status=ARCHIVED'))
      .set('Authorization', owner.auth);
    expect((retired.body as PlanList).data.map((p) => p.name)).toEqual(['Gold']);

    // The archived name is still taken.
    expect((await createPlan(owner, planInput('gold'))).status).toBe(409);

    const restored = await request(app)
      .patch(planUrl(plan.id))
      .set('Authorization', owner.auth)
      .send({ status: 'ACTIVE' });
    expect(dataOf(restored)).toMatchObject({ status: 'ACTIVE' });

    expect(
      (await request(app).delete(planUrl(plan.id)).set('Authorization', owner.auth)).status,
    ).toBe(404);
  });

  it('lists plans by sortOrder, then name', async () => {
    await createPlan(owner, planInput('Zumba', { sortOrder: 1 }));
    await createPlan(owner, planInput('Yearly', { sortOrder: 2 }));
    await createPlan(owner, planInput('Annual', { sortOrder: 2 }));
    const list = await request(app).get(plansUrl()).set('Authorization', owner.auth);
    expect((list.body as PlanList).data.map((p) => p.name)).toEqual(['Zumba', 'Annual', 'Yearly']);
  });

  it('lets every role read plans but only OWNER and MANAGER change them', async () => {
    const plan = dataOf(await createPlan(owner, planInput('Gold'))) as unknown as PlanBody;
    for (const role of ['RECEPTIONIST', 'TRAINER']) {
      const user = await createUser(app);
      await addStaff(app, owner, gymId, user, role);
      expect((await request(app).get(plansUrl()).set('Authorization', user.auth)).status).toBe(200);
      expect(
        (await request(app).get(planUrl(plan.id)).set('Authorization', user.auth)).status,
      ).toBe(200);
      const create = await createPlan(user, planInput(`By ${role}`));
      expect(create.status).toBe(403);
      expect(errorOf(create).code).toBe('INSUFFICIENT_ROLE');
      const edit = await request(app)
        .patch(planUrl(plan.id))
        .set('Authorization', user.auth)
        .send({ pricePaise: 1 });
      expect(edit.status).toBe(403);
    }

    const manager = await createUser(app);
    await addStaff(app, owner, gymId, manager, 'MANAGER');
    expect((await createPlan(manager, planInput('By manager'))).status).toBe(201);
  });

  it('limits plans to branches and filters by branch', async () => {
    const baner = await addBranch(app, owner, gymId, 'Baner');
    await createPlan(owner, planInput('Everywhere'));
    const banerOnly = await createPlan(
      owner,
      planInput('Baner only', { branchIds: [baner, baner] }),
    );
    expect(dataOf(banerOnly)).toMatchObject({ branchIds: [baner] });

    const atMain = await request(app)
      .get(plansUrl(`?branchId=${mainBranch}`))
      .set('Authorization', owner.auth);
    expect((atMain.body as PlanList).data.map((p) => p.name)).toEqual(['Everywhere']);
    const atBaner = await request(app)
      .get(plansUrl(`?branchId=${baner}`))
      .set('Authorization', owner.auth);
    expect((atBaner.body as PlanList).meta.total).toBe(2);

    // Making it gym-wide again.
    const wide = await request(app)
      .patch(planUrl((dataOf(banerOnly) as unknown as PlanBody).id))
      .set('Authorization', owner.auth)
      .send({ branchIds: null });
    expect(dataOf(wide)).toMatchObject({ branchIds: null });
  });

  it("refuses another gym's branch (or any unknown branch)", async () => {
    const other = await createUser(app);
    const otherGym = await createGym(app, other, 'Other Gym');
    const res = await createPlan(owner, planInput('Sneaky', { branchIds: [otherGym.branchId] }));
    expect(res.status).toBe(400);
    expect(errorOf(res).code).toBe('INVALID_BRANCH');
  });

  it('confines branch-restricted staff to plans at their branches', async () => {
    const baner = await addBranch(app, owner, gymId, 'Baner');
    const wide = dataOf(await createPlan(owner, planInput('Everywhere'))) as unknown as PlanBody;
    const mainOnly = dataOf(
      await createPlan(owner, planInput('Main only', { branchIds: [mainBranch] })),
    ) as unknown as PlanBody;

    const manager = await createUser(app);
    await addStaff(app, owner, gymId, manager, 'MANAGER', [baner]);

    // Sees gym-wide plans, not other branches' plans.
    const list = await request(app).get(plansUrl()).set('Authorization', manager.auth);
    expect((list.body as PlanList).data.map((p) => p.name)).toEqual(['Everywhere']);
    expect(
      (await request(app).get(planUrl(mainOnly.id)).set('Authorization', manager.auth)).status,
    ).toBe(404);

    // Cannot create or change gym-wide plans, nor plans outside their branches.
    for (const res of [
      await createPlan(manager, planInput('Wide by manager')),
      await createPlan(manager, planInput('Main by manager', { branchIds: [mainBranch] })),
      await request(app)
        .patch(planUrl(wide.id))
        .set('Authorization', manager.auth)
        .send({ pricePaise: 1 }),
    ]) {
      expect(res.status).toBe(403);
      expect(errorOf(res).code).toBe('BRANCH_RESTRICTED');
    }
    const ownPlan = await createPlan(
      manager,
      planInput('Baner by manager', { branchIds: [baner] }),
    );
    expect(ownPlan.status).toBe(201);
    const widen = await request(app)
      .patch(planUrl((dataOf(ownPlan) as unknown as PlanBody).id))
      .set('Authorization', manager.auth)
      .send({ branchIds: null });
    expect(errorOf(widen).code).toBe('BRANCH_RESTRICTED');
  });

  it(`allows at most ${MAX_ACTIVE_PLANS_PER_GYM} active plans`, async () => {
    for (let i = 0; i < MAX_ACTIVE_PLANS_PER_GYM; i++) {
      expect((await createPlan(owner, planInput(`Plan ${i}`))).status).toBe(201);
    }
    const over = await createPlan(owner, planInput('One too many'));
    expect(over.status).toBe(403);
    expect(errorOf(over).code).toBe('PLAN_LIMIT_REACHED');

    // Archiving frees a slot; restoring needs one.
    const list = await request(app).get(plansUrl('?pageSize=1')).set('Authorization', owner.auth);
    const first = (list.body as PlanList).data[0]!;
    await request(app)
      .patch(planUrl(first.id))
      .set('Authorization', owner.auth)
      .send({ status: 'ARCHIVED' });
    expect((await createPlan(owner, planInput('One too many'))).status).toBe(201);
    const restore = await request(app)
      .patch(planUrl(first.id))
      .set('Authorization', owner.auth)
      .send({ status: 'ACTIVE' });
    expect(errorOf(restore).code).toBe('PLAN_LIMIT_REACHED');
  });
});
