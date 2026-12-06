import type { TenantDb } from '../../config/tenancy.js';
import type { LeadKind, LeadStatus, Prisma } from '../../generated/prisma/client.js';

// Leads: enquiries and trial requests. The gym's context sees the gym's leads; a user's own
// context (withUserContext) sees only that user's enquiries, read-only. Never deleted.

export const leadInclude = {
  branch: { select: { id: true, name: true } },
  member: { select: { id: true, fullName: true, memberNumber: true } },
  handledBy: { select: { id: true, fullName: true } },
} as const satisfies Prisma.LeadInclude;

export type LeadRow = Prisma.LeadGetPayload<{ include: typeof leadInclude }>;

export const OPEN_STATUSES: LeadStatus[] = ['NEW', 'CONTACTED'];

export function findOpenLeadOfUser(db: TenantDb, gymId: string, branchId: string, userId: string) {
  return db.lead.findFirst({
    where: { gymId, branchId, userId, status: { in: OPEN_STATUSES } },
    select: { id: true },
  });
}

export function createLead(db: TenantDb, data: Prisma.LeadUncheckedCreateInput) {
  return db.lead.create({ data, include: leadInclude });
}

export async function listLeads(
  db: TenantDb,
  gymId: string,
  filter: {
    status?: LeadStatus | undefined;
    kind?: LeadKind | undefined;
    branchId?: string | undefined;
    /** Branch-restricted staff: only these branches. */
    visibleBranchIds: string[] | null;
    search?: string | undefined;
    skip: number;
    take: number;
  },
): Promise<{ items: LeadRow[]; total: number }> {
  const and: Prisma.LeadWhereInput[] = [{ gymId }];
  if (filter.status) and.push({ status: filter.status });
  if (filter.kind) and.push({ kind: filter.kind });
  if (filter.branchId) and.push({ branchId: filter.branchId });
  if (filter.visibleBranchIds) and.push({ branchId: { in: filter.visibleBranchIds } });
  if (filter.search) {
    and.push({
      OR: [
        { fullName: { contains: filter.search, mode: 'insensitive' } },
        { email: { contains: filter.search, mode: 'insensitive' } },
        { phone: { contains: filter.search.replace(/[\s-]/g, '') } },
      ],
    });
  }
  const where: Prisma.LeadWhereInput = { AND: and };
  // One after the other: a transaction's connection runs one query at a time.
  const items = await db.lead.findMany({
    where,
    include: leadInclude,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    skip: filter.skip,
    take: filter.take,
  });
  const total = await db.lead.count({ where });
  return { items, total };
}

export function findLead(db: TenantDb, gymId: string, leadId: string) {
  return db.lead.findFirst({ where: { id: leadId, gymId }, include: leadInclude });
}

/** Locks one lead until the transaction ends (status changes and conversion race). */
export async function lockLead(db: TenantDb, gymId: string, leadId: string): Promise<void> {
  await db.$queryRaw`
    SELECT id FROM leads WHERE id = ${leadId}::uuid AND gym_id = ${gymId}::uuid FOR UPDATE`;
}

export function updateLead(
  db: TenantDb,
  gymId: string,
  leadId: string,
  data: Prisma.LeadUncheckedUpdateManyInput,
) {
  return db.lead.updateMany({ where: { id: leadId, gymId }, data });
}

/** Staff to tell about a new lead: active owners and managers who can see the branch. */
export function listLeadRecipients(db: TenantDb, gymId: string, branchId: string) {
  return db.gymStaff.findMany({
    where: {
      gymId,
      status: 'ACTIVE',
      role: { in: ['OWNER', 'MANAGER'] },
      OR: [{ branchAccess: { none: {} } }, { branchAccess: { some: { branchId } } }],
    },
    select: { userId: true },
  });
}

// ----- The person who sent them (user context) -----------------------------------------------

export const myLeadSelect = {
  id: true,
  gymId: true,
  branchId: true,
  userId: true,
  kind: true,
  fullName: true,
  phone: true,
  email: true,
  message: true,
  preferredDate: true,
  status: true,
  createdAt: true,
  updatedAt: true,
} as const satisfies Prisma.LeadSelect;

export type MyLeadRow = Prisma.LeadGetPayload<{ select: typeof myLeadSelect }>;

/** In the user's own context RLS shows only their rows; the userId filter says so again. */
export async function listMyLeads(
  db: TenantDb,
  userId: string,
  page: { skip: number; take: number },
): Promise<{ items: MyLeadRow[]; total: number }> {
  const where: Prisma.LeadWhereInput = { userId };
  const items = await db.lead.findMany({
    where,
    select: myLeadSelect,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    ...page,
  });
  const total = await db.lead.count({ where });
  return { items, total };
}

export function findMyLead(db: TenantDb, userId: string, leadId: string) {
  return db.lead.findFirst({ where: { id: leadId, userId }, select: myLeadSelect });
}

/** Closes the user's own open lead. False when it was no longer open. */
export async function withdrawLead(
  db: TenantDb,
  gymId: string,
  userId: string,
  leadId: string,
): Promise<boolean> {
  const { count } = await db.lead.updateMany({
    where: { id: leadId, gymId, userId, status: { in: OPEN_STATUSES } },
    data: { status: 'CLOSED', closedAt: new Date(), statusNote: 'Withdrawn by the person' },
  });
  return count === 1;
}

/** Names of branches (and their gyms) for the user's enquiries, in one gym's context. */
export function findBranchNames(db: TenantDb, gymId: string, branchIds: string[]) {
  return db.gymBranch.findMany({
    where: { gymId, id: { in: branchIds } },
    select: { id: true, name: true, gym: { select: { name: true } } },
  });
}
