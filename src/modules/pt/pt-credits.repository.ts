import type { TenantDb } from '../../config/tenancy.js';
import type { Prisma } from '../../generated/prisma/client.js';

// Tenant tables: require a TenantDb, and still filter by gymId explicitly.

const staffName = { select: { id: true, status: true, user: { select: { fullName: true } } } };

export const creditInclude = {
  trainer: staffName,
  branch: { select: { name: true, timezone: true } },
  member: { select: { homeBranchId: true } },
  subscription: {
    select: {
      startDate: true,
      endDate: true,
      cancelledAt: true,
      freezes: { select: { startDate: true, endDate: true } },
    },
  },
  sessions: {
    orderBy: [{ sessionDate: 'desc' }, { createdAt: 'desc' }],
    include: { trainer: staffName },
  },
} satisfies Prisma.PtCreditInclude;

export type CreditWithDetails = Prisma.PtCreditGetPayload<{ include: typeof creditInclude }>;

export function findCredit(db: TenantDb, gymId: string, creditId: string) {
  return db.ptCredit.findUnique({
    where: { gymId_id: { gymId, id: creditId } },
    include: creditInclude,
  });
}

export function findCreditBySubscription(db: TenantDb, gymId: string, subscriptionId: string) {
  return db.ptCredit.findUnique({
    where: { gymId_subscriptionId: { gymId, subscriptionId } },
    select: { id: true },
  });
}

export async function listCredits(
  db: TenantDb,
  where: Prisma.PtCreditWhereInput & { gymId: string },
  page: { skip: number; take: number },
): Promise<{ items: CreditWithDetails[]; total: number }> {
  // One after the other: a transaction's connection runs one query at a time.
  const items = await db.ptCredit.findMany({
    where,
    include: creditInclude,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    ...page,
  });
  const total = await db.ptCredit.count({ where });
  return { items, total };
}

/**
 * Credits that may still be in use: not cancelled and with sessions left. Status (dates) is
 * decided by the caller in the credit's time zone.
 */
export function openCreditsWhere(
  db: TenantDb,
  gymId: string,
): Prisma.PtCreditWhereInput & { gymId: string } {
  return { gymId, cancelledAt: null, sessionsUsed: { lt: db.ptCredit.fields.sessionsTotal } };
}

export function createCredit(
  db: TenantDb,
  data: Omit<Prisma.PtCreditUncheckedCreateInput, 'id' | 'sessions'>,
) {
  return db.ptCredit.create({ data, select: { id: true } });
}

export function updateCredit(
  db: TenantDb,
  gymId: string,
  creditId: string,
  data: Prisma.PtCreditUncheckedUpdateInput,
) {
  return db.ptCredit.update({ where: { gymId_id: { gymId, id: creditId } }, data });
}

/** Uses one session if any is left. Atomic: concurrent loggers can never overdraw a credit. */
export async function useSession(db: TenantDb, gymId: string, creditId: string): Promise<boolean> {
  const updated = await db.$executeRaw`
    UPDATE pt_credits SET sessions_used = sessions_used + 1, updated_at = now()
     WHERE gym_id = ${gymId}::uuid AND id = ${creditId}::uuid
       AND cancelled_at IS NULL AND sessions_used < sessions_total`;
  return updated === 1;
}

/** Gives back one session (after voiding one). */
export async function returnSession(db: TenantDb, gymId: string, creditId: string): Promise<void> {
  await db.$executeRaw`
    UPDATE pt_credits SET sessions_used = sessions_used - 1, updated_at = now()
     WHERE gym_id = ${gymId}::uuid AND id = ${creditId}::uuid AND sessions_used > 0`;
}

export function createSession(db: TenantDb, data: Prisma.PtSessionUncheckedCreateInput) {
  return db.ptSession.create({ data });
}

/** Voids a session that is not voided yet; returns whether it did. */
export async function voidSession(
  db: TenantDb,
  gymId: string,
  creditId: string,
  sessionId: string,
  data: { voidedById: string; voidReason: string },
): Promise<boolean> {
  const { count } = await db.ptSession.updateMany({
    where: { gymId, creditId, id: sessionId, voidedAt: null },
    data: { ...data, voidedAt: new Date() },
  });
  return count === 1;
}

export function findSession(db: TenantDb, gymId: string, creditId: string, sessionId: string) {
  return db.ptSession.findFirst({ where: { gymId, creditId, id: sessionId } });
}
