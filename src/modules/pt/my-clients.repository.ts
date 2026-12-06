import type { TenantDb } from '../../config/tenancy.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { currentCutoff, memberInclude, searchCondition } from '../members/members.repository.js';
import { openCreditsWhere } from './pt-credits.repository.js';

// A trainer's clients: members assigned to them, and members with PT sessions left with them.

const clientInclude = (db: TenantDb, gymId: string, staffId: string) => ({
  ...memberInclude(currentCutoff()),
  ptCredits: {
    where: { ...openCreditsWhere(db, gymId), trainerStaffId: staffId },
    select: { id: true },
  },
});

export type ClientRow = Prisma.MemberGetPayload<{
  include: ReturnType<typeof clientInclude>;
}>;

export async function listClients(
  db: TenantDb,
  gymId: string,
  staffId: string,
  filter: { search?: string; skip: number; take: number },
): Promise<{ items: ClientRow[]; total: number }> {
  const where: Prisma.MemberWhereInput = {
    gymId,
    status: 'ACTIVE',
    OR: [
      { assignedTrainerStaffId: staffId },
      { ptCredits: { some: { ...openCreditsWhere(db, gymId), trainerStaffId: staffId } } },
    ],
    AND: filter.search ? [searchCondition(filter.search)] : [],
  };
  // One after the other: a transaction's connection runs one query at a time.
  const items = await db.member.findMany({
    where,
    include: clientInclude(db, gymId, staffId),
    orderBy: [{ fullName: 'asc' }, { memberNumber: 'asc' }],
    skip: filter.skip,
    take: filter.take,
  });
  const total = await db.member.count({ where });
  return { items, total };
}

/**
 * One member, if they are this trainer's client: assigned to them, or with any PT credit (past
 * ones included, so the trainer keeps their history) that has them as trainer.
 */
export function findClient(db: TenantDb, gymId: string, staffId: string, memberId: string) {
  return db.member.findFirst({
    where: {
      gymId,
      id: memberId,
      OR: [
        { assignedTrainerStaffId: staffId },
        { ptCredits: { some: { trainerStaffId: staffId } } },
      ],
    },
    include: clientInclude(db, gymId, staffId),
  });
}
