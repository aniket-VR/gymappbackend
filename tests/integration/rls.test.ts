import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { disconnectDatabase, prisma } from '../../src/config/database.js';
import {
  isRowLevelSecurityEnforced,
  withTenant,
  withUserContext,
} from '../../src/config/tenancy.js';
import { captureEmails } from '../setup/auth-helpers.js';
import { databaseReachable, resetDatabase } from '../setup/db.js';
import { createGym, createUser } from '../setup/gym-helpers.js';

const app = createApp();

// These tests talk to PostgreSQL directly, bypassing every application-level check, to prove the
// database policies hold on their own.
describe.skipIf(!databaseReachable)('Row-Level Security (real PostgreSQL)', () => {
  let gymA: { gymId: string; branchId: string };
  let gymB: { gymId: string; branchId: string };
  let ownerA: { id: string };

  beforeEach(async () => {
    await resetDatabase();
    captureEmails();
    const a = await createUser(app);
    const b = await createUser(app);
    ownerA = a;
    gymA = await createGym(app, a, 'Gym A');
    gymB = await createGym(app, b, 'Gym B');
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await disconnectDatabase();
  });

  it('the API database role cannot bypass Row-Level Security', async () => {
    // Fails when TEST_DATABASE_URL is a superuser: the suite must run as the restricted role.
    await expect(isRowLevelSecurityEnforced()).resolves.toBe(true);
  });

  it('shows no tenant rows at all without tenant context (default deny)', async () => {
    expect(await prisma.gymBranch.count()).toBe(0);
    expect(await prisma.gymStaff.count()).toBe(0);
    expect(await prisma.staffProfile.count()).toBe(0);
    expect(await prisma.trainerProfile.count()).toBe(0);
    expect(await prisma.trainerBranch.count()).toBe(0);
    expect(await prisma.membershipPlan.count()).toBe(0);
    expect(await prisma.membershipPlanBranch.count()).toBe(0);
  });

  it('isolates Phase 5 tables (plans written in gym A are invisible and immutable from gym B)', async () => {
    const plan = await withTenant({ gymId: gymA.gymId, userId: ownerA.id }, async (db) => {
      const created = await db.membershipPlan.create({
        data: {
          gymId: gymA.gymId,
          name: 'Gold',
          durationValue: 1,
          durationUnit: 'MONTH',
          pricePaise: 100000,
        },
      });
      await db.membershipPlanBranch.create({
        data: { gymId: gymA.gymId, planId: created.id, branchId: gymA.branchId },
      });
      return created;
    });
    const fromB = await withTenant({ gymId: gymB.gymId, userId: ownerA.id }, async (db) => ({
      plans: await db.membershipPlan.count(),
      branches: await db.membershipPlanBranch.count(),
      updated: (
        await db.membershipPlan.updateMany({ where: { id: plan.id }, data: { pricePaise: 1 } })
      ).count,
    }));
    expect(fromB).toEqual({ plans: 0, branches: 0, updated: 0 });
  });

  it('enforces plan CHECK constraints in the database itself', async () => {
    const insert = (data: {
      durationValue: number;
      durationUnit: 'DAY' | 'MONTH';
      pricePaise: number;
      freezeDaysAllowed?: number;
    }) =>
      withTenant({ gymId: gymA.gymId, userId: ownerA.id }, (db) =>
        db.membershipPlan.create({
          data: { gymId: gymA.gymId, name: `P${Math.random()}`, ...data },
        }),
      );
    await expect(
      insert({ durationValue: 121, durationUnit: 'MONTH', pricePaise: 1 }),
    ).rejects.toThrow();
    await expect(
      insert({ durationValue: 1, durationUnit: 'MONTH', pricePaise: -1 }),
    ).rejects.toThrow();
    await expect(
      insert({ durationValue: 1, durationUnit: 'MONTH', pricePaise: 1, freezeDaysAllowed: 5 }),
    ).rejects.toThrow();
    await expect(
      insert({ durationValue: 365, durationUnit: 'DAY', pricePaise: 1 }),
    ).resolves.toBeTruthy();
  });

  it('isolates Phase 4 tables too (profiles written in gym A are invisible from gym B)', async () => {
    const staffA = await withTenant({ gymId: gymA.gymId, userId: ownerA.id }, (db) =>
      db.gymStaff.findFirstOrThrow({ where: { gymId: gymA.gymId } }),
    );
    await withTenant({ gymId: gymA.gymId, userId: ownerA.id }, async (db) => {
      await db.staffProfile.create({
        data: { gymId: gymA.gymId, staffId: staffA.id, jobTitle: 'Head coach' },
      });
      await db.trainerProfile.create({ data: { gymId: gymA.gymId, staffId: staffA.id } });
      await db.trainerBranch.create({
        data: { gymId: gymA.gymId, staffId: staffA.id, branchId: gymA.branchId },
      });
    });
    const fromB = await withTenant({ gymId: gymB.gymId, userId: ownerA.id }, async (db) => ({
      profiles: await db.staffProfile.count(),
      trainers: await db.trainerProfile.count(),
      branches: await db.trainerBranch.count(),
    }));
    expect(fromB).toEqual({ profiles: 0, trainers: 0, branches: 0 });
  });

  it('shows only the current gym, even when the query forgets to filter by gym', async () => {
    const branches = await withTenant({ gymId: gymA.gymId, userId: ownerA.id }, (db) =>
      db.gymBranch.findMany(),
    );
    expect(branches.map((b) => b.gymId)).toEqual([gymA.gymId]);

    const byId = await withTenant({ gymId: gymA.gymId, userId: ownerA.id }, (db) =>
      db.gymBranch.findUnique({ where: { id: gymB.branchId } }),
    );
    expect(byId).toBeNull();
  });

  it('refuses to write a row into another gym', async () => {
    await expect(
      withTenant({ gymId: gymA.gymId, userId: ownerA.id }, (db) =>
        db.gymBranch.create({
          data: {
            gymId: gymB.gymId,
            name: 'Smuggled',
            addressLine1: 'x',
            city: 'x',
            state: 'x',
            postalCode: 'x',
          },
        }),
      ),
    ).rejects.toThrow();
  });

  it("cannot update or delete another gym's rows", async () => {
    const result = await withTenant({ gymId: gymA.gymId, userId: ownerA.id }, async (db) => ({
      updated: await db.gymBranch.updateMany({
        where: { id: gymB.branchId },
        data: { name: 'Hacked' },
      }),
      deleted: await db.gymStaff.deleteMany({ where: { gymId: gymB.gymId } }),
    }));
    expect(result.updated.count).toBe(0);
    expect(result.deleted.count).toBe(0);
  });

  it('user context exposes only that user’s own staff rows', async () => {
    const rows = await withUserContext(ownerA.id, (db) => db.gymStaff.findMany());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ userId: ownerA.id, gymId: gymA.gymId, role: 'OWNER' });
    expect(await withUserContext(ownerA.id, (db) => db.gymBranch.count())).toBe(0);
  });

  it('does not leak context to the next transaction on the same connection pool', async () => {
    await withTenant({ gymId: gymA.gymId, userId: ownerA.id }, (db) => db.gymBranch.count());
    const leaked = await prisma.$transaction((tx) => tx.gymBranch.count());
    expect(leaked).toBe(0);
  });
});
