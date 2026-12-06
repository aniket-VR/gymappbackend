import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { disconnectDatabase, prisma } from '../../src/config/database.js';
import type { Prisma } from '../../src/generated/prisma/client.js';
import {
  isRowLevelSecurityEnforced,
  withReportTenant,
  withTenant,
  withPlatformContext,
  withPublicContext,
  withUserContext,
  withWorkerContext,
} from '../../src/config/tenancy.js';
import * as reports from '../../src/modules/reports/reports.repository.js';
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
    expect(await prisma.member.count()).toBe(0);
    expect(await prisma.memberSubscription.count()).toBe(0);
    expect(await prisma.subscriptionFreeze.count()).toBe(0);
    expect(await prisma.expenseCategory.count()).toBe(0);
    expect(await prisma.expense.count()).toBe(0);
    expect(await prisma.notification.count()).toBe(0);
    expect(await prisma.notificationDelivery.count()).toBe(0);
    expect(await prisma.gymNotificationSettings.count()).toBe(0);
    expect(await prisma.platformSubscription.count()).toBe(0);
    expect(await prisma.platformInvoice.count()).toBe(0);
    expect(await prisma.platformPlanRequest.count()).toBe(0);
    expect(await prisma.platformInvoiceSequence.count()).toBe(0);
  });

  /** A member of gym A with one subscription and one freeze, written directly. */
  async function seedMemberInGymA(userId: string | null) {
    return withTenant({ gymId: gymA.gymId, userId: ownerA.id }, async (db) => {
      const plan = await db.membershipPlan.create({
        data: {
          gymId: gymA.gymId,
          name: 'Gold',
          durationValue: 1,
          durationUnit: 'MONTH',
          pricePaise: 1000,
        },
      });
      const member = await db.member.create({
        data: {
          gymId: gymA.gymId,
          memberNumber: 1,
          homeBranchId: gymA.branchId,
          fullName: 'Asha',
          phone: '+919876543210',
          joinedOn: new Date('2026-01-01'),
          userId,
          linkedAt: userId ? new Date() : null,
        },
      });
      const sub = await db.memberSubscription.create({
        data: {
          gymId: gymA.gymId,
          memberId: member.id,
          planId: plan.id,
          branchId: gymA.branchId,
          planName: 'Gold',
          durationValue: 1,
          durationUnit: 'MONTH',
          ptSessionsIncluded: 0,
          freezeDaysAllowed: 5,
          freezeCountAllowed: 1,
          pricePaise: 1000,
          admissionFeePaise: 0,
          totalPaise: 1000,
          gstRateBps: 0,
          startDate: new Date('2026-01-01'),
          baseEndDate: new Date('2026-01-31'),
          endDate: new Date('2026-02-02'),
        },
      });
      await db.subscriptionFreeze.create({
        data: {
          gymId: gymA.gymId,
          subscriptionId: sub.id,
          startDate: new Date('2026-01-10'),
          endDate: new Date('2026-01-11'),
        },
      });
      return { plan, member, sub };
    });
  }

  it('isolates Phase 6 tables between gyms', async () => {
    const { member } = await seedMemberInGymA(null);
    const fromB = await withTenant({ gymId: gymB.gymId, userId: ownerA.id }, async (db) => ({
      members: await db.member.count(),
      subscriptions: await db.memberSubscription.count(),
      freezes: await db.subscriptionFreeze.count(),
      updated: (await db.member.updateMany({ where: { id: member.id }, data: { fullName: 'x' } }))
        .count,
    }));
    expect(fromB).toEqual({ members: 0, subscriptions: 0, freezes: 0, updated: 0 });
  });

  /** A PT package, a PACKAGE credit with one session, for the seeded member of gym A. */
  async function seedPtInGymA(memberId: string) {
    return withTenant({ gymId: gymA.gymId, userId: ownerA.id }, async (db) => {
      const staff = await db.gymStaff.findFirstOrThrow({ where: { gymId: gymA.gymId } });
      const pkg = await db.ptPackage.create({
        data: {
          gymId: gymA.gymId,
          name: '10 PT',
          sessionCount: 10,
          validityDays: 30,
          pricePaise: 500,
        },
      });
      const credit = await db.ptCredit.create({
        data: {
          gymId: gymA.gymId,
          memberId,
          trainerStaffId: staff.id,
          branchId: gymA.branchId,
          source: 'PACKAGE',
          packageId: pkg.id,
          name: '10 PT',
          sessionsTotal: 10,
          sessionsUsed: 1,
          startDate: new Date('2026-01-01'),
          endDate: new Date('2026-01-30'),
          pricePaise: 500,
          totalPaise: 500,
        },
      });
      await db.ptSession.create({
        data: {
          gymId: gymA.gymId,
          creditId: credit.id,
          memberId,
          trainerStaffId: staff.id,
          sessionDate: new Date('2026-01-02'),
        },
      });
      return { staff, pkg, credit };
    });
  }

  it('isolates Phase 6b (personal training) tables between gyms', async () => {
    const { member } = await seedMemberInGymA(null);
    const { credit } = await seedPtInGymA(member.id);
    expect(await prisma.ptPackage.count()).toBe(0); // default deny
    expect(await prisma.ptCredit.count()).toBe(0);
    expect(await prisma.ptSession.count()).toBe(0);
    const fromB = await withTenant({ gymId: gymB.gymId, userId: ownerA.id }, async (db) => ({
      packages: await db.ptPackage.count(),
      credits: await db.ptCredit.count(),
      sessions: await db.ptSession.count(),
      updated: (
        await db.ptCredit.updateMany({ where: { id: credit.id }, data: { sessionsUsed: 0 } })
      ).count,
    }));
    expect(fromB).toEqual({ packages: 0, credits: 0, sessions: 0, updated: 0 });
  });

  it('the member app reads its own PT credits and sessions, read-only', async () => {
    const person = await createUser(app);
    const { member } = await seedMemberInGymA(person.id);
    const { credit } = await seedPtInGymA(member.id);
    const own = await withUserContext(person.id, async (db) => ({
      credits: await db.ptCredit.count(),
      sessions: await db.ptSession.count(),
      packages: await db.ptPackage.count(),
      updated: (
        await db.ptCredit.updateMany({ where: { id: credit.id }, data: { sessionsUsed: 0 } })
      ).count,
      deleted: (await db.ptSession.deleteMany({})).count,
    }));
    expect(own).toEqual({ credits: 1, sessions: 1, packages: 0, updated: 0, deleted: 0 });
    const stranger = await createUser(app);
    expect(await withUserContext(stranger.id, (db) => db.ptCredit.count())).toBe(0);
    expect(await withUserContext(stranger.id, (db) => db.ptSession.count())).toBe(0);
  });

  it('the database refuses an overdrawn or inconsistent PT credit', async () => {
    const { member } = await seedMemberInGymA(null);
    const { credit } = await seedPtInGymA(member.id);
    const update = (data: Prisma.PtCreditUncheckedUpdateInput) =>
      withTenant({ gymId: gymA.gymId, userId: ownerA.id }, (db) =>
        db.ptCredit.update({ where: { id: credit.id }, data }),
      );
    await expect(update({ sessionsUsed: 11 })).rejects.toThrow(); // more than bought
    await expect(update({ totalPaise: 1 })).rejects.toThrow(); // money does not add up
    await expect(update({ cancelledAt: new Date() })).rejects.toThrow(); // no reason
    await expect(update({ packageId: null })).rejects.toThrow(); // PACKAGE without a package
    // A session must belong to the same member as its credit.
    const other = await withTenant({ gymId: gymA.gymId, userId: ownerA.id }, (db) =>
      db.member.create({
        data: {
          gymId: gymA.gymId,
          memberNumber: 2,
          homeBranchId: gymA.branchId,
          fullName: 'Other',
          phone: '+919876543211',
          joinedOn: new Date('2026-01-01'),
        },
      }),
    );
    await expect(
      withTenant({ gymId: gymA.gymId, userId: ownerA.id }, (db) =>
        db.ptSession.create({
          data: {
            gymId: gymA.gymId,
            creditId: credit.id,
            memberId: other.id,
            trainerStaffId: credit.trainerStaffId,
            sessionDate: new Date('2026-01-03'),
          },
        }),
      ),
    ).rejects.toThrow();
    await expect(update({ sessionsUsed: 10 })).resolves.toBeTruthy();
  });

  /** A check-in of the seeded member, written directly in gym A. */
  const writeCheckIn = (data: Partial<Prisma.CheckInUncheckedCreateInput> & { memberId: string }) =>
    withTenant({ gymId: gymA.gymId, userId: ownerA.id }, (db) =>
      db.checkIn.create({
        data: {
          gymId: gymA.gymId,
          branchId: gymA.branchId,
          visitDate: new Date('2026-01-05'),
          method: 'DESK',
          ...data,
        },
      }),
    );

  it('isolates Phase 7 check-ins between gyms; the member app reads its own', async () => {
    const person = await createUser(app);
    const { member, sub } = await seedMemberInGymA(person.id);
    const row = await writeCheckIn({ memberId: member.id, subscriptionId: sub.id });
    expect(await prisma.checkIn.count()).toBe(0); // default deny
    const fromB = await withTenant({ gymId: gymB.gymId, userId: ownerA.id }, async (db) => ({
      count: await db.checkIn.count(),
      updated: (await db.checkIn.updateMany({ where: { id: row.id }, data: { voidReason: 'x' } }))
        .count,
    }));
    expect(fromB).toEqual({ count: 0, updated: 0 });

    const own = await withUserContext(person.id, async (db) => ({
      count: await db.checkIn.count(),
      deleted: (await db.checkIn.deleteMany({})).count,
    }));
    expect(own).toEqual({ count: 1, deleted: 0 });
    const stranger = await createUser(app);
    expect(await withUserContext(stranger.id, (db) => db.checkIn.count())).toBe(0);
  });

  it('the database allows one live check-in per member per day, and consistent overrides', async () => {
    const { member, sub } = await seedMemberInGymA(null);
    const first = await writeCheckIn({ memberId: member.id, subscriptionId: sub.id });
    await expect(writeCheckIn({ memberId: member.id, subscriptionId: sub.id })).rejects.toThrow(); // same day
    await expect(
      writeCheckIn({ memberId: member.id, visitDate: new Date('2026-01-06') }),
    ).rejects.toThrow(); // neither a subscription nor an override
    await expect(
      writeCheckIn({
        memberId: member.id,
        visitDate: new Date('2026-01-06'),
        method: 'QR',
        overrideCode: 'NO_MEMBERSHIP',
        overrideReason: 'x',
      }),
    ).rejects.toThrow(); // self check-ins are never overrides
    await expect(
      writeCheckIn({ memberId: member.id, visitDate: new Date('2026-01-06'), overrideCode: 'X' }),
    ).rejects.toThrow(); // override without a reason
    await expect(
      withTenant({ gymId: gymA.gymId, userId: ownerA.id }, (db) =>
        db.checkIn.update({ where: { id: first.id }, data: { voidedAt: new Date() } }),
      ),
    ).rejects.toThrow(); // void without a reason
    // Voided, the day is free again.
    await withTenant({ gymId: gymA.gymId, userId: ownerA.id }, (db) =>
      db.checkIn.update({
        where: { id: first.id },
        data: { voidedAt: new Date(), voidReason: 'Wrong member' },
      }),
    );
    await expect(
      writeCheckIn({ memberId: member.id, subscriptionId: sub.id }),
    ).resolves.toBeTruthy();
  });

  /** A payment for the seeded subscription, written directly in gym A. */
  const writePayment = (data: Partial<Prisma.PaymentUncheckedCreateInput> & { memberId: string }) =>
    withTenant({ gymId: gymA.gymId, userId: ownerA.id }, (db) =>
      db.payment.create({
        data: {
          gymId: gymA.gymId,
          branchId: gymA.branchId,
          kind: 'PAYMENT',
          amountPaise: 100,
          method: 'CASH',
          paidAt: new Date('2026-01-05T10:00:00Z'),
          paidOn: new Date('2026-01-05'),
          financialYear: '2025-26',
          receiptNumber: 1,
          receiptNo: 'RCPT/2025-26/000001',
          issuerName: 'Gym A',
          ...data,
        },
      }),
    );

  it('isolates Phase 8 payments and receipt counters; the member app reads its own', async () => {
    const person = await createUser(app);
    const { member, sub } = await seedMemberInGymA(person.id);
    const payment = await writePayment({ memberId: member.id, subscriptionId: sub.id });
    await withTenant({ gymId: gymA.gymId, userId: ownerA.id }, (db) =>
      db.receiptSequence.create({
        data: { gymId: gymA.gymId, kind: 'PAYMENT', financialYear: '2025-26', lastNumber: 1 },
      }),
    );
    expect(await prisma.payment.count()).toBe(0); // default deny
    expect(await prisma.receiptSequence.count()).toBe(0);
    const fromB = await withTenant({ gymId: gymB.gymId, userId: ownerA.id }, async (db) => ({
      payments: await db.payment.count(),
      sequences: await db.receiptSequence.count(),
      updated: (
        await db.payment.updateMany({ where: { id: payment.id }, data: { amountPaise: 1 } })
      ).count,
    }));
    expect(fromB).toEqual({ payments: 0, sequences: 0, updated: 0 });

    const own = await withUserContext(person.id, async (db) => ({
      payments: await db.payment.count(),
      sequences: await db.receiptSequence.count(),
      updated: (
        await db.payment.updateMany({ where: { id: payment.id }, data: { amountPaise: 1 } })
      ).count,
    }));
    expect(own).toEqual({ payments: 1, sequences: 0, updated: 0 });
    const stranger = await createUser(app);
    expect(await withUserContext(stranger.id, (db) => db.payment.count())).toBe(0);
  });

  it("the database keeps balances within the sale's total and payments well-formed", async () => {
    const { member, sub } = await seedMemberInGymA(null);
    const setPaid = (amountPaidPaise: number) =>
      withTenant({ gymId: gymA.gymId, userId: ownerA.id }, (db) =>
        db.memberSubscription.update({ where: { id: sub.id }, data: { amountPaidPaise } }),
      );
    await expect(setPaid(1001)).rejects.toThrow(); // total is 1000
    await expect(setPaid(-1)).rejects.toThrow();
    await expect(setPaid(1000)).resolves.toBeTruthy();

    const other = await withTenant({ gymId: gymA.gymId, userId: ownerA.id }, (db) =>
      db.member.create({
        data: {
          gymId: gymA.gymId,
          memberNumber: 2,
          homeBranchId: gymA.branchId,
          fullName: 'Other',
          phone: '+919876543212',
          joinedOn: new Date('2026-01-01'),
        },
      }),
    );
    // A payment must be for exactly one sale, of the same member.
    await expect(writePayment({ memberId: member.id })).rejects.toThrow();
    await expect(writePayment({ memberId: other.id, subscriptionId: sub.id })).rejects.toThrow();
    // Refunds need a reason; amounts are positive; one receipt number per series and year.
    await expect(
      writePayment({ memberId: member.id, subscriptionId: sub.id, kind: 'REFUND' }),
    ).rejects.toThrow();
    await expect(
      writePayment({ memberId: member.id, subscriptionId: sub.id, amountPaise: 0 }),
    ).rejects.toThrow();
    await writePayment({ memberId: member.id, subscriptionId: sub.id });
    await expect(writePayment({ memberId: member.id, subscriptionId: sub.id })).rejects.toThrow(); // receipt 1 again
    await expect(
      writePayment({
        memberId: member.id,
        subscriptionId: sub.id,
        kind: 'REFUND',
        note: 'Moving city',
      }),
    ).resolves.toBeTruthy(); // the refund series has its own numbers
  });

  it('isolates Phase 9 expenses and categories, with no member-app access', async () => {
    const asA = <T>(fn: (db: Parameters<Parameters<typeof withTenant>[1]>[0]) => Promise<T>) =>
      withTenant({ gymId: gymA.gymId, userId: ownerA.id }, fn);
    const rent = await asA((db) =>
      db.expenseCategory.findFirstOrThrow({ where: { gymId: gymA.gymId, name: 'Rent' } }),
    );
    const expense = await asA((db) =>
      db.expense.create({
        data: {
          gymId: gymA.gymId,
          branchId: gymA.branchId,
          categoryId: rent.id,
          amountPaise: 1000,
          method: 'CASH',
          description: 'Rent',
          paidAt: new Date(),
          spentOn: new Date('2026-01-01'),
        },
      }),
    );
    expect(await prisma.expense.count()).toBe(0); // default deny
    expect(await prisma.expenseCategory.count()).toBe(0);
    const fromB = await withTenant({ gymId: gymB.gymId, userId: ownerA.id }, async (db) => ({
      expenses: await db.expense.count(),
      categories: (await db.expenseCategory.findMany()).map((c) => c.gymId),
      updated: (
        await db.expense.updateMany({ where: { id: expense.id }, data: { amountPaise: 1 } })
      ).count,
    }));
    expect(fromB.expenses).toBe(0);
    expect(fromB.updated).toBe(0);
    expect(new Set(fromB.categories)).toEqual(new Set([gymB.gymId])); // only its own defaults
    // Gym B cannot file an expense under gym A's category (composite foreign key).
    await expect(
      withTenant({ gymId: gymB.gymId, userId: ownerA.id }, (db) =>
        db.expense.create({
          data: {
            gymId: gymB.gymId,
            branchId: gymB.branchId,
            categoryId: rent.id,
            amountPaise: 1000,
            method: 'CASH',
            description: 'x',
            paidAt: new Date(),
            spentOn: new Date('2026-01-01'),
          },
        }),
      ),
    ).rejects.toThrow();
    // No self policy: even gym A's own owner sees nothing in user context.
    expect(await withUserContext(ownerA.id, (db) => db.expense.count())).toBe(0);
    expect(await withUserContext(ownerA.id, (db) => db.expenseCategory.count())).toBe(0);
  });

  it('the database keeps expenses, payouts and pay settings well-formed', async () => {
    const asA = <T>(fn: (db: Parameters<Parameters<typeof withTenant>[1]>[0]) => Promise<T>) =>
      withTenant({ gymId: gymA.gymId, userId: ownerA.id }, fn);
    const { rent, salaries, staff } = await asA(async (db) => ({
      rent: await db.expenseCategory.findFirstOrThrow({ where: { name: 'Rent' } }),
      salaries: await db.expenseCategory.findFirstOrThrow({ where: { systemKey: 'SALARY' } }),
      staff: await db.gymStaff.findFirstOrThrow({ where: { gymId: gymA.gymId } }),
    }));
    const write = (data: Partial<Prisma.ExpenseUncheckedCreateInput>) =>
      asA((db) =>
        db.expense.create({
          data: {
            gymId: gymA.gymId,
            branchId: gymA.branchId,
            categoryId: rent.id,
            amountPaise: 1000,
            method: 'CASH',
            description: 'Bill',
            paidAt: new Date(),
            spentOn: new Date('2026-01-01'),
            ...data,
          },
        }),
      );
    await expect(write({ amountPaise: 0 })).rejects.toThrow();
    await expect(write({ gstPaise: 1001 })).rejects.toThrow(); // GST above the amount
    await expect(write({ description: '  ' })).rejects.toThrow();
    await expect(write({ staffId: staff.id })).rejects.toThrow(); // GENERAL with a staff member
    await expect(write({ kind: 'SALARY', categoryId: salaries.id })).rejects.toThrow(); // no staff
    await expect(
      write({
        kind: 'SALARY',
        categoryId: salaries.id,
        staffId: staff.id,
        payPeriod: new Date('2026-01-15'), // not the first of a month
      }),
    ).rejects.toThrow();
    await expect(
      write({
        kind: 'SALARY',
        categoryId: salaries.id,
        staffId: staff.id,
        payPeriod: new Date('2026-01-01'),
      }),
    ).resolves.toBeTruthy();
    await expect(write({ voidedAt: new Date() })).rejects.toThrow(); // void without a reason

    // System categories cannot be archived; pay and limits stay in range.
    await expect(
      asA((db) =>
        db.expenseCategory.update({ where: { id: salaries.id }, data: { status: 'ARCHIVED' } }),
      ),
    ).rejects.toThrow();
    await expect(
      asA((db) =>
        db.staffProfile.create({
          data: { gymId: gymA.gymId, staffId: staff.id, monthlySalaryPaise: -1 },
        }),
      ),
    ).rejects.toThrow();
  });

  it('isolates Phase 10 notifications; users read their own and may only mark them read', async () => {
    const person = await createUser(app);
    const asA = <T>(fn: (db: Parameters<Parameters<typeof withTenant>[1]>[0]) => Promise<T>) =>
      withTenant({ gymId: gymA.gymId, userId: ownerA.id }, fn);
    const n = await asA(async (db) => {
      await db.gymNotificationSettings.create({ data: { gymId: gymA.gymId } });
      const created = await db.notification.create({
        data: { gymId: gymA.gymId, userId: person.id, type: 'CHECK_IN', title: 'Hi', body: 'Body' },
      });
      await db.notificationDelivery.create({
        data: { gymId: gymA.gymId, notificationId: created.id, userId: person.id, channel: 'PUSH' },
      });
      return created;
    });
    // Default deny, and gym B sees nothing.
    expect(await prisma.notification.count()).toBe(0);
    expect(await prisma.notificationDelivery.count()).toBe(0);
    expect(await prisma.gymNotificationSettings.count()).toBe(0);
    const fromB = await withTenant({ gymId: gymB.gymId, userId: ownerA.id }, async (db) => ({
      notifications: await db.notification.count(),
      deliveries: await db.notificationDelivery.count(),
      settings: await db.gymNotificationSettings.count(),
      deleted: (await db.notification.deleteMany({})).count,
    }));
    expect(fromB).toEqual({ notifications: 0, deliveries: 0, settings: 0, deleted: 0 });

    // The recipient (user context) reads it and marks it read...
    const own = await withUserContext(person.id, async (db) => ({
      notifications: await db.notification.count(),
      deliveries: await db.notificationDelivery.count(),
      marked: (await db.notification.updateMany({ data: { readAt: new Date() } })).count,
      deleted: (await db.notification.deleteMany({})).count,
    }));
    expect(own).toEqual({ notifications: 1, deliveries: 0, marked: 1, deleted: 0 });
    // ...but cannot change anything else (column privilege), even on their own row.
    await expect(
      withUserContext(person.id, (db) =>
        db.notification.updateMany({ where: { id: n.id }, data: { title: 'Forged' } }),
      ),
    ).rejects.toThrow(/permission denied/);
    // Nor can the gym itself rewrite what was sent.
    await expect(
      asA((db) => db.notification.update({ where: { id: n.id }, data: { body: 'Edited' } })),
    ).rejects.toThrow(/permission denied/);
    // Another user sees nothing.
    expect(await withUserContext(ownerA.id, (db) => db.notification.count())).toBe(0);
  });

  it('the worker context lists due deliveries across gyms, read-only, and nothing else', async () => {
    const person = await createUser(app);
    for (const gym of [gymA, gymB]) {
      await withTenant({ gymId: gym.gymId, userId: ownerA.id }, async (db) => {
        const created = await db.notification.create({
          data: { gymId: gym.gymId, userId: person.id, type: 'CHECK_IN', title: 'T', body: 'B' },
        });
        await db.notificationDelivery.create({
          data: {
            gymId: gym.gymId,
            notificationId: created.id,
            userId: person.id,
            channel: 'EMAIL',
          },
        });
      });
    }
    const seen = await withWorkerContext(async (db) => ({
      deliveries: (await db.notificationDelivery.findMany()).map((d) => d.gymId).sort(),
      notifications: await db.notification.count(),
      members: await db.member.count(),
      updated: (await db.notificationDelivery.updateMany({ data: { attempts: 9 } })).count,
      deleted: (await db.notificationDelivery.deleteMany({})).count,
    }));
    expect(seen).toEqual({
      deliveries: [gymA.gymId, gymB.gymId].sort(),
      notifications: 0,
      members: 0,
      updated: 0,
      deleted: 0,
    });
    // Outside the worker context the flag is off.
    expect(await prisma.notificationDelivery.count()).toBe(0);
  });

  /** A platform invoice for a gym, written in the platform context. */
  const invoiceData = (gymId: string, planId: string, n: number) => ({
    gymId,
    planId,
    planName: 'Starter',
    billingCycle: 'MONTHLY' as const,
    periodStart: new Date('2027-01-01'),
    periodEnd: new Date('2027-01-31'),
    financialYear: '2026-27',
    invoiceNumber: n,
    invoiceNo: `GC/2026-27/${n}`,
    listPricePaise: 11800,
    totalPaise: 11800,
    gstRateBps: 1800,
    taxablePaise: 10000,
    gstPaise: 1800,
    sellerName: 'GymConnect',
    buyerName: 'Gym',
    issuedOn: new Date('2026-12-25'),
    dueOn: new Date('2027-01-01'),
  });

  it('gyms read their own billing rows but cannot change them; only the platform context can', async () => {
    const plan = await prisma.platformPlan.findFirstOrThrow({ where: { code: 'starter' } });
    const invoice = await withPlatformContext((db) =>
      db.platformInvoice.create({ data: invoiceData(gymA.gymId, plan.id, 1) }),
    );
    const platform = await withPlatformContext(async (db) => ({
      subscriptions: await db.platformSubscription.count(),
      invoices: await db.platformInvoice.count(),
      branches: await db.gymBranch.count(),
      members: await db.member.count(),
      notifications: await db.notification.count(),
    }));
    // Every gym's billing rows, and nothing of the gyms' own data.
    expect(platform).toEqual({
      subscriptions: 2,
      invoices: 1,
      branches: 0,
      members: 0,
      notifications: 0,
    });

    const asA = { gymId: gymA.gymId, userId: ownerA.id };
    const seen = await withTenant(asA, async (db) => ({
      subscriptions: await db.platformSubscription.count(),
      invoices: await db.platformInvoice.count(),
      markedPaid: (
        await db.platformInvoice.updateMany({
          data: { status: 'PAID', paidAt: new Date(), paidOn: new Date(), paymentMethod: 'CASH' },
        })
      ).count,
      trialExtended: (
        await db.platformSubscription.updateMany({ data: { trialEndOn: new Date('2030-01-01') } })
      ).count,
      sequences: await db.platformInvoiceSequence.count(),
    }));
    expect(seen).toEqual({
      subscriptions: 1,
      invoices: 1,
      markedPaid: 0,
      trialExtended: 0,
      sequences: 0,
    });
    // Gym B sees nothing of gym A's invoice.
    await withTenant({ gymId: gymB.gymId, userId: ownerA.id }, async (db) => {
      expect(await db.platformInvoice.findUnique({ where: { id: invoice.id } })).toBeNull();
    });
    // No inserting invoices, no deleting billing rows, no bumping invoice numbers from a gym.
    await expect(
      withTenant(asA, (db) =>
        db.platformInvoice.create({ data: invoiceData(gymA.gymId, plan.id, 2) }),
      ),
    ).rejects.toThrow();
    await expect(withTenant(asA, (db) => db.platformSubscription.deleteMany({}))).rejects.toThrow();
    await expect(
      withTenant(asA, (db) =>
        db.platformInvoiceSequence.create({ data: { financialYear: '2026-27', lastNumber: 99 } }),
      ),
    ).rejects.toThrow();
    // Requests: a gym writes its own, never another gym's.
    await withTenant(asA, (db) =>
      db.platformPlanRequest.create({
        data: { gymId: gymA.gymId, planId: plan.id, billingCycle: 'MONTHLY' },
      }),
    );
    await expect(
      withTenant(asA, (db) =>
        db.platformPlanRequest.create({
          data: { gymId: gymB.gymId, planId: plan.id, billingCycle: 'MONTHLY' },
        }),
      ),
    ).rejects.toThrow();
    // Outside the platform context the flag is off.
    expect(await prisma.platformInvoice.count()).toBe(0);
  });

  it('the database keeps billing rows well-formed', async () => {
    const plan = await prisma.platformPlan.findFirstOrThrow({ where: { code: 'starter' } });
    const create = (data: Partial<ReturnType<typeof invoiceData>> & Record<string, unknown>) =>
      withPlatformContext((db) =>
        db.platformInvoice.create({ data: { ...invoiceData(gymA.gymId, plan.id, 7), ...data } }),
      );
    await expect(create({ totalPaise: 11000 })).rejects.toThrow();
    await expect(
      create({ discountPaise: 100, totalPaise: 11700, gstPaise: 1700 }),
    ).rejects.toThrow();
    await expect(create({ status: 'PAID' })).rejects.toThrow();
    await expect(create({ periodEnd: new Date('2026-12-31') })).rejects.toThrow();
    // One live renewal invoice per gym and start date.
    await create({ autoRenewal: true });
    await expect(
      create({ autoRenewal: true, invoiceNumber: 8, invoiceNo: 'GC/2026-27/8' }),
    ).rejects.toThrow();
    // One open tier request per gym.
    const request = { gymId: gymA.gymId, planId: plan.id, billingCycle: 'MONTHLY' as const };
    await withTenant({ gymId: gymA.gymId, userId: ownerA.id }, (db) =>
      db.platformPlanRequest.create({ data: request }),
    );
    await expect(
      withTenant({ gymId: gymA.gymId, userId: ownerA.id }, (db) =>
        db.platformPlanRequest.create({ data: request }),
      ),
    ).rejects.toThrow();
    // One trial tier.
    await expect(
      prisma.platformPlan.update({ where: { id: plan.id }, data: { isTrialDefault: true } }),
    ).rejects.toThrow();
  });

  it('the public context reads published listings only, nothing else of a gym, and never writes', async () => {
    const asA = { gymId: gymA.gymId, userId: ownerA.id };
    const plan = await withTenant(asA, (db) =>
      db.membershipPlan.create({
        data: {
          gymId: gymA.gymId,
          name: 'Monthly',
          durationValue: 1,
          durationUnit: 'MONTH',
          pricePaise: 100000,
        },
      }),
    );
    const hidden = await withTenant(asA, (db) =>
      db.membershipPlan.create({
        data: {
          gymId: gymA.gymId,
          name: 'Staff only',
          durationValue: 1,
          durationUnit: 'MONTH',
          pricePaise: 1,
        },
      }),
    );
    const listing = await withTenant(asA, async (db) => {
      const created = await db.branchListing.create({
        data: {
          gymId: gymA.gymId,
          branchId: gymA.branchId,
          slug: 'gym-a-main',
          description: 'Gym A',
        },
      });
      await db.branchListingHours.create({
        data: {
          gymId: gymA.gymId,
          listingId: created.id,
          weekday: 1,
          opensMinute: 0,
          closesMinute: 60,
        },
      });
      await db.branchListingPlan.create({
        data: { gymId: gymA.gymId, listingId: created.id, planId: plan.id },
      });
      await db.member.create({
        data: {
          gymId: gymA.gymId,
          memberNumber: 1,
          homeBranchId: gymA.branchId,
          fullName: 'Hidden Member',
          phone: '+919800000001',
          joinedOn: new Date('2026-01-01'),
        },
      });
      return created;
    });
    // Gym B's listing stays a draft.
    await withTenant({ gymId: gymB.gymId, userId: ownerA.id }, (db) =>
      db.branchListing.create({
        data: { gymId: gymB.gymId, branchId: gymB.branchId, slug: 'gym-b-main', description: 'B' },
      }),
    );
    const counts = () =>
      withPublicContext(async (db) => ({
        listings: await db.branchListing.count(),
        hours: await db.branchListingHours.count(),
        featured: await db.branchListingPlan.count(),
        branches: await db.gymBranch.count(),
        plans: await db.membershipPlan.count(),
        members: await db.member.count(),
        staff: await db.gymStaff.count(),
        leads: await db.lead.count(),
        payments: await db.payment.count(),
      }));
    const none = {
      listings: 0,
      hours: 0,
      featured: 0,
      branches: 0,
      plans: 0,
      members: 0,
      staff: 0,
      leads: 0,
      payments: 0,
    };
    expect(await counts()).toEqual(none);
    // Bounded: a runaway anonymous query is cancelled.
    const settings = await withPublicContext(
      (db) =>
        db.$queryRaw<{ timeout: string; readOnly: string }[]>`
        SELECT current_setting('statement_timeout') AS timeout,
               current_setting('transaction_read_only') AS "readOnly"`,
    );
    expect(settings).toEqual([{ timeout: '3s', readOnly: 'on' }]);

    await withTenant(asA, (db) =>
      db.branchListing.update({
        where: { id: listing.id },
        data: { isPublished: true, publishedAt: new Date() },
      }),
    );
    expect(await counts()).toEqual({
      ...none,
      listings: 1,
      hours: 1,
      featured: 1,
      branches: 1,
      plans: 1,
    });
    // Only the featured plan, never the gym's other plans.
    expect(
      await withPublicContext((db) => db.membershipPlan.findUnique({ where: { id: hidden.id } })),
    ).toBeNull();

    // Read-only transaction, and no policy allows writes anyway.
    await expect(
      withPublicContext((db) => db.branchListing.updateMany({ data: { description: 'Defaced' } })),
    ).rejects.toThrow();
    await expect(
      withPublicContext((db) =>
        db.lead.create({
          data: {
            gymId: gymA.gymId,
            branchId: gymA.branchId,
            kind: 'ENQUIRY',
            fullName: 'Spammer',
            phone: '+919800000002',
          },
        }),
      ),
    ).rejects.toThrow();
    // The flag means nothing together with a gym context: tenant isolation still applies.
    const mixed = await withTenant({ gymId: gymB.gymId, userId: ownerA.id }, async (db) => {
      await db.$queryRaw`SELECT set_config('app.public', 'on', true)`;
      return db.branchListing.count();
    });
    expect(mixed).toBe(1); // gym B's own draft only
    // Archived featured plans and inactive branches disappear from the public context.
    await withTenant(asA, (db) =>
      db.membershipPlan.update({ where: { id: plan.id }, data: { status: 'ARCHIVED' } }),
    );
    await withTenant(asA, (db) =>
      db.gymBranch.update({ where: { id: gymA.branchId }, data: { isActive: false } }),
    );
    expect(await counts()).toEqual({ ...none, listings: 1, hours: 1, featured: 1 });
  });

  it('isolates leads between gyms; the enquirer reads their own, read-only; leads are never deleted', async () => {
    const person = await createUser(app);
    const lead = await withTenant({ gymId: gymA.gymId, userId: person.id }, (db) =>
      db.lead.create({
        data: {
          gymId: gymA.gymId,
          branchId: gymA.branchId,
          userId: person.id,
          kind: 'ENQUIRY',
          fullName: 'Asha Patil',
          phone: '+919800000003',
        },
      }),
    );
    expect(
      await withTenant({ gymId: gymB.gymId, userId: ownerA.id }, (db) => db.lead.count()),
    ).toBe(0);
    await expect(
      withTenant({ gymId: gymB.gymId, userId: ownerA.id }, (db) =>
        db.lead.create({
          data: {
            gymId: gymA.gymId,
            branchId: gymA.branchId,
            kind: 'ENQUIRY',
            fullName: 'Cross gym',
            phone: '+919800000004',
          },
        }),
      ),
    ).rejects.toThrow();
    const self = await withUserContext(person.id, async (db) => ({
      seen: await db.lead.count(),
      changed: (await db.lead.updateMany({ data: { status: 'CLOSED', closedAt: new Date() } }))
        .count,
    }));
    expect(self).toEqual({ seen: 1, changed: 0 });
    expect(await withUserContext(ownerA.id, (db) => db.lead.count())).toBe(0);
    await expect(
      withTenant({ gymId: gymA.gymId, userId: ownerA.id }, (db) =>
        db.lead.delete({ where: { id: lead.id } }),
      ),
    ).rejects.toThrow();
  });

  it('the database keeps listings and leads well-formed', async () => {
    const asA = <T>(fn: (db: Parameters<Parameters<typeof withTenant>[1]>[0]) => Promise<T>) =>
      withTenant({ gymId: gymA.gymId, userId: ownerA.id }, fn);
    const listing = (data: Partial<Prisma.BranchListingUncheckedCreateInput>) =>
      asA((db) =>
        db.branchListing.create({
          data: { gymId: gymA.gymId, branchId: gymA.branchId, slug: 'valid-slug', ...data },
        }),
      );
    await expect(listing({ slug: 'Bad Slug' })).rejects.toThrow();
    await expect(listing({ isPublished: true, publishedAt: new Date() })).rejects.toThrow();
    await expect(listing({ latitude: 18.5 })).rejects.toThrow();
    await expect(listing({ latitude: 91, longitude: 0 })).rejects.toThrow();
    await expect(listing({ websiteUrl: 'javascript:alert(1)' })).rejects.toThrow();
    await expect(
      listing({ photoUrls: Array.from({ length: 11 }, (_, i) => `https://x.com/${i}`) }),
    ).rejects.toThrow();
    const ok = await listing({});
    const hours = (opensMinute: number, closesMinute: number) =>
      asA((db) =>
        db.branchListingHours.create({
          data: { gymId: gymA.gymId, listingId: ok.id, weekday: 1, opensMinute, closesMinute },
        }),
      );
    await hours(360, 720);
    await hours(720, 1440);
    await expect(hours(700, 800)).rejects.toThrow();
    await expect(hours(100, 100)).rejects.toThrow();
    await expect(hours(0, 1441)).rejects.toThrow();

    const person = await createUser(app);
    const lead = (data: Partial<Prisma.LeadUncheckedCreateInput>) =>
      asA((db) =>
        db.lead.create({
          data: {
            gymId: gymA.gymId,
            branchId: gymA.branchId,
            kind: 'ENQUIRY',
            fullName: 'Asha Patil',
            phone: '+919800000005',
            ...data,
          },
        }),
      );
    await expect(lead({ phone: '98000' })).rejects.toThrow();
    await expect(lead({ kind: 'TRIAL_VISIT' })).rejects.toThrow();
    await expect(lead({ status: 'CONVERTED', closedAt: new Date() })).rejects.toThrow();
    await expect(lead({ status: 'CLOSED' })).rejects.toThrow();
    await expect(lead({ email: 'Upper@Example.com' })).rejects.toThrow();
    // One open lead per person per branch; closed ones do not count.
    await lead({ userId: person.id, status: 'CLOSED', closedAt: new Date() });
    await lead({ userId: person.id });
    await expect(lead({ userId: person.id, status: 'CONTACTED' })).rejects.toThrow();
  });

  it('the database keeps notifications, deliveries and settings well-formed', async () => {
    const person = await createUser(app);
    const asA = <T>(fn: (db: Parameters<Parameters<typeof withTenant>[1]>[0]) => Promise<T>) =>
      withTenant({ gymId: gymA.gymId, userId: ownerA.id }, fn);
    const write = (data: Partial<Prisma.NotificationUncheckedCreateInput>) =>
      asA((db) =>
        db.notification.create({
          data: {
            gymId: gymA.gymId,
            userId: person.id,
            type: 'CHECK_IN',
            title: 'T',
            body: 'B',
            ...data,
          },
        }),
      );
    await expect(write({ title: ' ' })).rejects.toThrow();
    await expect(write({ data: [] })).rejects.toThrow(); // must be an object
    await expect(write({ type: 'MEMBERSHIP_EXPIRING' })).rejects.toThrow(); // needs a dedupe key
    await write({ type: 'MEMBERSHIP_EXPIRING', dedupeKey: 'k' });
    await expect(write({ type: 'MEMBERSHIP_EXPIRING', dedupeKey: 'k' })).rejects.toThrow(); // twice
    const n = await write({});
    await expect(
      asA((db) =>
        db.notificationDelivery.create({
          data: {
            gymId: gymA.gymId,
            notificationId: n.id,
            userId: person.id,
            channel: 'EMAIL',
            status: 'SENT',
          },
        }),
      ),
    ).rejects.toThrow(); // SENT without sentAt
    const settings = (data: Partial<Prisma.GymNotificationSettingsUncheckedCreateInput>) =>
      asA((db) =>
        db.gymNotificationSettings.upsert({
          where: { gymId: gymA.gymId },
          create: { gymId: gymA.gymId, ...data },
          update: data,
        }),
      );
    await expect(settings({ expiryReminderDays: [] })).rejects.toThrow();
    await expect(settings({ expiryReminderDays: [61] })).rejects.toThrow();
    await expect(settings({ reminderHour: 24 })).rejects.toThrow();
    await expect(settings({ expiryReminderDays: [30, 7, 1] })).resolves.toBeTruthy();
  });

  it("the member app (user context) reads only the user's own membership, read-only", async () => {
    const person = await createUser(app);
    const { member } = await seedMemberInGymA(person.id);

    const own = await withUserContext(person.id, async (db) => ({
      members: await db.member.count(),
      subscriptions: await db.memberSubscription.count(),
      freezes: await db.subscriptionFreeze.count(),
      branches: (await db.gymBranch.findMany()).map((b) => b.gymId),
      plans: await db.membershipPlan.count(),
      staff: await db.gymStaff.count(),
    }));
    expect(own).toEqual({
      members: 1,
      subscriptions: 1,
      freezes: 1,
      branches: [gymA.gymId], // branches of gyms they belong to, for names and time zones
      plans: 0,
      staff: 0,
    });

    // Self policies are read-only.
    const writes = await withUserContext(person.id, async (db) => ({
      updated: (await db.member.updateMany({ where: { id: member.id }, data: { fullName: 'x' } }))
        .count,
      deleted: (await db.subscriptionFreeze.deleteMany({})).count,
    }));
    expect(writes).toEqual({ updated: 0, deleted: 0 });

    // Another user sees nothing.
    const stranger = await createUser(app);
    expect(await withUserContext(stranger.id, (db) => db.member.count())).toBe(0);
    expect(await withUserContext(stranger.id, (db) => db.memberSubscription.count())).toBe(0);
  });

  it('self policies do not apply inside a gym context', async () => {
    // ownerA is a member of their own gym A; inside gym B's context that row stays hidden.
    await seedMemberInGymA(ownerA.id);
    const fromB = await withTenant({ gymId: gymB.gymId, userId: ownerA.id }, async (db) => ({
      members: await db.member.count(),
      subscriptions: await db.memberSubscription.count(),
      branches: (await db.gymBranch.findMany()).map((b) => b.gymId),
    }));
    expect(fromB).toEqual({ members: 0, subscriptions: 0, branches: [gymB.gymId] });
  });

  it('the database refuses overlapping live subscriptions and inconsistent money', async () => {
    const { sub } = await seedMemberInGymA(null);
    // Another subscription for the same member, like the seeded one unless overridden.
    const copy = (overrides: Partial<Prisma.MemberSubscriptionUncheckedCreateInput>) =>
      withTenant({ gymId: gymA.gymId, userId: ownerA.id }, (db) =>
        db.memberSubscription.create({
          data: {
            gymId: sub.gymId,
            memberId: sub.memberId,
            planId: sub.planId,
            branchId: sub.branchId,
            planName: sub.planName,
            durationValue: sub.durationValue,
            durationUnit: sub.durationUnit,
            ptSessionsIncluded: 0,
            freezeDaysAllowed: 0,
            freezeCountAllowed: 0,
            pricePaise: 1000,
            admissionFeePaise: 0,
            totalPaise: 1000,
            gstRateBps: 0,
            startDate: sub.startDate,
            baseEndDate: sub.baseEndDate,
            endDate: sub.endDate,
            ...overrides,
          },
        }),
      );
    await expect(
      copy({
        startDate: new Date('2026-02-01'),
        baseEndDate: new Date('2026-02-28'),
        endDate: new Date('2026-02-28'),
      }),
    ).rejects.toThrow();
    await expect(
      copy({
        startDate: new Date('2026-03-01'),
        baseEndDate: new Date('2026-03-31'),
        endDate: new Date('2026-03-31'),
        totalPaise: 5,
      }),
    ).rejects.toThrow();
    await expect(
      copy({
        startDate: new Date('2026-03-01'),
        baseEndDate: new Date('2026-03-31'),
        endDate: new Date('2026-03-31'),
        discountPaise: 10,
        totalPaise: 990,
      }),
    ).rejects.toThrow(); // no reason
    // Not overlapping, or overlapping only a cancelled one: fine.
    await expect(
      copy({
        startDate: new Date('2026-03-01'),
        baseEndDate: new Date('2026-03-31'),
        endDate: new Date('2026-03-31'),
      }),
    ).resolves.toBeTruthy();
    await withTenant({ gymId: gymA.gymId, userId: ownerA.id }, (db) =>
      db.memberSubscription.update({
        where: { id: sub.id },
        data: { cancelledAt: new Date(), cancelReason: 'x' },
      }),
    );
    await expect(copy({ cancelledAt: null, cancelReason: null })).resolves.toBeTruthy();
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

  it("report queries see nothing of another gym, even when given that gym's id", async () => {
    const day = new Date().toISOString().slice(0, 10);
    await withTenant({ gymId: gymB.gymId, userId: ownerA.id }, async (db) => {
      const category = await db.expenseCategory.findFirstOrThrow({ where: { systemKey: null } });
      await db.expense.create({
        data: {
          gymId: gymB.gymId,
          branchId: gymB.branchId,
          categoryId: category.id,
          amountPaise: 5000,
          method: 'CASH',
          description: 'Rent',
          paidAt: new Date(),
          spentOn: new Date(`${day}T00:00:00.000Z`),
        },
      });
    });
    const range = { from: day, to: day };
    const scopeB = { gymId: gymB.gymId, branchIds: null };
    // Layer 1 bypassed on purpose: gym A's context, gym B's id in the SQL.
    const fromA = await withReportTenant({ gymId: gymA.gymId, userId: ownerA.id }, async (db) => ({
      expenses: await reports.expenseAggregates(db, scopeB, range, 'day', null),
      branches: await reports.listBranches(db, gymB.gymId),
    }));
    expect(fromA).toEqual({ expenses: [], branches: [] });
    const fromB = await withReportTenant({ gymId: gymB.gymId, userId: ownerA.id }, (db) =>
      reports.expenseAggregates(db, scopeB, range, 'day', null),
    );
    expect(fromB.map((e) => e.amountPaise)).toEqual([5000]);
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
