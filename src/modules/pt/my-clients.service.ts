import { withTenant } from '../../config/tenancy.js';
import type { TenantContext } from '../../middlewares/requireGymPermission.js';
import { NotFoundError } from '../../utils/errors.js';
import { type PaginationMeta, toSkipTake } from '../../utils/pagination.js';
import * as repository from './my-clients.repository.js';
import { type ClientData, type ListClientsQuery, toClientData } from './my-clients.types.js';
import { listCredits } from './pt-credits.repository.js';
import { type PtCreditCoreData, toPtCreditCoreData } from './pt-credits.types.js';

// The trainer's own view of their clients. Everything is filtered by the caller's own staff id,
// so a trainer never sees members who are not theirs.

/** PT credits shown on a client's page. */
const CREDITS_SHOWN = 50;

export async function listMyClients(
  tenant: TenantContext,
  query: ListClientsQuery,
): Promise<{ data: ClientData[]; meta: PaginationMeta }> {
  const { items, total } = await withTenant(tenant, (db) =>
    repository.listClients(db, tenant.gymId, tenant.staffId, {
      search: query.search,
      ...toSkipTake(query),
    }),
  );
  return {
    data: items.map((member) => toClientData(member, tenant.staffId)),
    meta: { page: query.page, pageSize: query.pageSize, total },
  };
}

export async function getMyClient(
  tenant: TenantContext,
  memberId: string,
): Promise<ClientData & { ptCredits: PtCreditCoreData[] }> {
  return withTenant(tenant, async (db) => {
    const member = await repository.findClient(db, tenant.gymId, tenant.staffId, memberId);
    if (!member) throw new NotFoundError('Client not found', 'CLIENT_NOT_FOUND');
    const { items } = await listCredits(
      db,
      { gymId: tenant.gymId, memberId, trainerStaffId: tenant.staffId },
      { skip: 0, take: CREDITS_SHOWN },
    );
    return { ...toClientData(member, tenant.staffId), ptCredits: items.map(toPtCreditCoreData) };
  });
}
