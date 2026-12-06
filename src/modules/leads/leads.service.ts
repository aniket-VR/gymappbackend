import { logger } from '../../config/logger.js';
import {
  type TenantDb,
  withPublicContext,
  withSystemTenant,
  withTenant,
  withUserContext,
} from '../../config/tenancy.js';
import type { TenantContext } from '../../middlewares/requireGymPermission.js';
import { addDays, fromCalendarDate, todayIn } from '../../utils/dates.js';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../utils/errors.js';
import { type PaginationMeta, toSkipTake } from '../../utils/pagination.js';
import { loadEntitlement } from '../billing/billing.entitlement.js';
import * as discoveryRepository from '../discovery/discovery.repository.js';
import { MAX_TRIAL_DAYS_AHEAD } from '../discovery/discovery.rules.js';
import { publicListingNotFound } from '../discovery/discovery.service.js';
import type { CreateEnquiryBody } from '../discovery/discovery.validation.js';
import * as membersRepository from '../members/members.repository.js';
import {
  assertBranchInScope,
  isMemberVisible,
  loadOpenBranch,
  memberNotFound,
} from '../members/members.service.js';
import { Outbox } from '../notifications/notifications.outbox.js';
import * as templates from '../notifications/notifications.templates.js';
import { hasPermission } from '../roles/roles.permissions.js';
import { findUserById } from '../users/users.repository.js';
import * as repository from './leads.repository.js';
import { type LeadData, type MyEnquiryData, toLeadData, toMyEnquiryData } from './leads.types.js';
import type {
  ConvertLeadBody,
  ListLeadsQuery,
  ListMyEnquiriesQuery,
  UpdateLeadBody,
} from './leads.validation.js';

// Leads: what people send from a public listing (an enquiry or a free trial request) and how the
// desk works them. The gym is always the one that owns the listing, found from its slug on the
// server; nothing the client sends picks a gym.

const leadNotFound = () => new NotFoundError('Lead not found', 'LEAD_NOT_FOUND');
const leadClosed = () =>
  new ConflictError('This lead is already converted or closed', 'LEAD_NOT_OPEN');

// ----- The person (signed-in user) ---------------------------------------------------------------

/** Sends an enquiry or trial request to a published listing's branch. */
export async function createEnquiry(
  userId: string,
  slug: string,
  input: CreateEnquiryBody,
): Promise<MyEnquiryData> {
  const listing = await withPublicContext((db) =>
    discoveryRepository.findPublishedListing(db, slug),
  );
  if (!listing) throw publicListingNotFound();

  if (input.kind === 'TRIAL_VISIT' && input.preferredDate) {
    const today = todayIn(listing.branch.timezone);
    if (input.preferredDate < today || input.preferredDate > addDays(today, MAX_TRIAL_DAYS_AHEAD)) {
      throw new ValidationError([
        {
          location: 'body',
          path: 'preferredDate',
          message: `must be between today and ${MAX_TRIAL_DAYS_AHEAD} days ahead (branch's local date)`,
        },
      ]);
    }
  }
  // users has no RLS; the account email is the default way to reply.
  const user = await findUserById(userId);
  const email = input.email ?? user?.email ?? null;

  const outbox = new Outbox();
  const lead = await withTenant({ gymId: listing.gymId, userId }, async (db) => {
    // Re-read in the gym's context: still published (an owner may have just unpublished it).
    const current = await discoveryRepository.findListingByBranch(
      db,
      listing.gymId,
      listing.branchId,
    );
    if (!current?.isPublished || current.id !== listing.id) throw publicListingNotFound();
    if ((await loadEntitlement(db, listing.gymId)).readOnly) {
      throw new ConflictError(
        'This gym is not taking enquiries online right now. Please contact it directly.',
        'ENQUIRIES_PAUSED',
      );
    }
    if (await repository.findOpenLeadOfUser(db, listing.gymId, listing.branchId, userId)) {
      throw new ConflictError(
        'You already have an open enquiry with this branch. Withdraw it to send a new one.',
        'ENQUIRY_ALREADY_OPEN',
      );
    }
    const created = await repository.createLead(db, {
      gymId: listing.gymId,
      branchId: listing.branchId,
      listingId: listing.id,
      userId,
      kind: input.kind,
      fullName: input.fullName,
      phone: input.phone,
      email,
      message: input.message ? input.message : null,
      preferredDate:
        input.kind === 'TRIAL_VISIT' && input.preferredDate
          ? fromCalendarDate(input.preferredDate)
          : null,
    });
    const content = templates.leadReceived({
      gymId: listing.gymId,
      branchName: listing.branch.name,
      leadId: created.id,
      kind: created.kind,
      fullName: created.fullName,
      preferredDate: input.kind === 'TRIAL_VISIT' ? (input.preferredDate ?? null) : null,
    });
    for (const staff of await repository.listLeadRecipients(db, listing.gymId, listing.branchId)) {
      await outbox.notify(db, { gymId: listing.gymId, userId: staff.userId, content });
    }
    return created;
  });
  outbox.flush();
  logger.info(
    { audit: true, gymId: listing.gymId, userId, leadId: lead.id, kind: lead.kind },
    'Enquiry received',
  );
  return toMyEnquiryData(lead, { gymName: listing.gym.name, branchName: listing.branch.name });
}

/** Gym and branch names for the user's enquiries, read in each gym's own context. */
async function namesFor(
  leads: { gymId: string; branchId: string }[],
): Promise<Map<string, { gymName: string; branchName: string }>> {
  const names = new Map<string, { gymName: string; branchName: string }>();
  const byGym = new Map<string, Set<string>>();
  for (const lead of leads) {
    const set = byGym.get(lead.gymId) ?? new Set<string>();
    set.add(lead.branchId);
    byGym.set(lead.gymId, set);
  }
  for (const [gymId, branchIds] of byGym) {
    const branches = await withSystemTenant(gymId, (db) =>
      repository.findBranchNames(db, gymId, [...branchIds]),
    );
    for (const b of branches) names.set(b.id, { gymName: b.gym.name, branchName: b.name });
  }
  return names;
}

export async function listMyEnquiries(
  userId: string,
  query: ListMyEnquiriesQuery,
): Promise<{ data: MyEnquiryData[]; meta: PaginationMeta }> {
  const { items, total } = await withUserContext(userId, (db) =>
    repository.listMyLeads(db, userId, toSkipTake(query)),
  );
  const names = await namesFor(items);
  return {
    data: items.map((item) => toMyEnquiryData(item, names.get(item.branchId))),
    meta: { page: query.page, pageSize: query.pageSize, total },
  };
}

/** The person closes their own open enquiry. */
export async function withdrawEnquiry(userId: string, leadId: string): Promise<MyEnquiryData> {
  // The user's own context shows only their own leads: this is the ownership check.
  const lead = await withUserContext(userId, (db) => repository.findMyLead(db, userId, leadId));
  if (!lead) throw leadNotFound();
  // The gym comes from the lead row the user owns, never from the request.
  const updated = await withTenant({ gymId: lead.gymId, userId }, async (db) => {
    await repository.lockLead(db, lead.gymId, leadId);
    if (!(await repository.withdrawLead(db, lead.gymId, userId, leadId))) throw leadClosed();
    return db.lead.findFirstOrThrow({
      where: { id: leadId, gymId: lead.gymId, userId },
      select: repository.myLeadSelect,
    });
  });
  const names = await namesFor([updated]);
  return toMyEnquiryData(updated, names.get(updated.branchId));
}

// ----- The gym's staff ---------------------------------------------------------------------------

/** A lead the caller may see (branch-restricted staff: their branches only). */
async function loadVisibleLead(db: TenantDb, tenant: TenantContext, leadId: string) {
  const lead = await repository.findLead(db, tenant.gymId, leadId);
  if (!lead || !isMemberVisible(tenant, lead.branchId)) throw leadNotFound();
  return lead;
}

export async function listLeads(
  tenant: TenantContext,
  query: ListLeadsQuery,
): Promise<{ data: LeadData[]; meta: PaginationMeta }> {
  const { items, total } = await withTenant(tenant, (db) =>
    repository.listLeads(db, tenant.gymId, {
      status: query.status,
      kind: query.kind,
      branchId: query.branchId,
      visibleBranchIds: tenant.branchIds,
      search: query.search,
      ...toSkipTake(query),
    }),
  );
  return {
    data: items.map(toLeadData),
    meta: { page: query.page, pageSize: query.pageSize, total },
  };
}

export async function getLead(tenant: TenantContext, leadId: string): Promise<LeadData> {
  return toLeadData(await withTenant(tenant, (db) => loadVisibleLead(db, tenant, leadId)));
}

/**
 * Status changes: NEW -> CONTACTED or CLOSED; CONTACTED -> CLOSED; CLOSED -> CONTACTED (reopen).
 * CONVERTED only through convert, and is final. A note alone can be set on any lead.
 */
export async function updateLead(
  tenant: TenantContext,
  leadId: string,
  input: UpdateLeadBody,
): Promise<LeadData> {
  return withTenant(tenant, async (db) => {
    await repository.lockLead(db, tenant.gymId, leadId);
    const lead = await loadVisibleLead(db, tenant, leadId);
    const data: Parameters<typeof repository.updateLead>[3] = { handledById: tenant.userId };
    if (input.note !== undefined) data.statusNote = input.note;
    if (input.status && input.status !== lead.status) {
      if (lead.status === 'CONVERTED') throw leadClosed();
      if (input.status === 'CONTACTED') {
        data.status = 'CONTACTED';
        data.contactedAt = lead.contactedAt ?? new Date();
        data.closedAt = null;
      } else {
        data.status = 'CLOSED';
        data.closedAt = new Date();
      }
    }
    await repository.updateLead(db, tenant.gymId, leadId, data);
    return toLeadData(await loadVisibleLead(db, tenant, leadId));
  });
}

/**
 * Marks an open lead as converted: to an existing member, or to a new member created from the
 * lead's details (who must still buy a plan). A new member is linked to the app account that
 * sent the enquiry, since it is that person's own request; an existing member never is.
 */
export async function convertLead(
  tenant: TenantContext,
  leadId: string,
  input: ConvertLeadBody,
): Promise<LeadData> {
  if (!hasPermission(tenant.role, 'members:write')) {
    throw new ForbiddenError(`Your role (${tenant.role}) cannot add members`, 'INSUFFICIENT_ROLE');
  }
  const converted = await withTenant(tenant, async (db) => {
    await repository.lockLead(db, tenant.gymId, leadId);
    const lead = await loadVisibleLead(db, tenant, leadId);
    if (!repository.OPEN_STATUSES.includes(lead.status)) throw leadClosed();

    let memberId: string;
    if (input.memberId) {
      const member = await membersRepository.findMember(db, tenant.gymId, input.memberId);
      if (!member || !isMemberVisible(tenant, member.homeBranchId)) throw memberNotFound();
      memberId = member.id;
    } else {
      const homeBranchId = input.homeBranchId ?? lead.branchId;
      assertBranchInScope(tenant, homeBranchId);
      const branch = await loadOpenBranch(db, tenant.gymId, homeBranchId);
      const today = todayIn(branch.timezone);
      if (input.joinedOn !== undefined && input.joinedOn > today) {
        throw new ValidationError([
          { location: 'body', path: 'joinedOn', message: 'must not be in the future' },
        ]);
      }
      const link = await accountToLink(db, tenant.gymId, lead.userId);
      const created = await membersRepository.createMember(db, {
        gymId: tenant.gymId,
        memberNumber: await membersRepository.nextMemberNumber(db, tenant.gymId),
        homeBranchId,
        fullName: lead.fullName,
        phone: lead.phone,
        email: lead.email,
        joinedOn: fromCalendarDate(input.joinedOn ?? today),
        createdById: tenant.userId,
        ...(link ? { userId: link, linkedAt: new Date() } : {}),
      });
      memberId = created.id;
    }
    await repository.updateLead(db, tenant.gymId, leadId, {
      status: 'CONVERTED',
      memberId,
      closedAt: new Date(),
      handledById: tenant.userId,
    });
    return loadVisibleLead(db, tenant, leadId);
  });
  logger.info(
    {
      audit: true,
      gymId: tenant.gymId,
      userId: tenant.userId,
      leadId,
      memberId: converted.memberId,
    },
    'Lead converted',
  );
  return toLeadData(converted);
}

/** The enquirer's account, when it may be linked to a new member of this gym. */
async function accountToLink(
  db: TenantDb,
  gymId: string,
  userId: string | null,
): Promise<string | null> {
  if (!userId) return null;
  const user = await findUserById(userId);
  if (!user || user.status !== 'ACTIVE' || !user.emailVerifiedAt) return null;
  if (await membersRepository.findMemberByUser(db, gymId, userId)) return null;
  return userId;
}
