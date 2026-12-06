import type { Prisma } from '../generated/prisma/client.js';
import { prisma } from './database.js';

/**
 * Tenant isolation, layer 2 of 2 (layer 1 is requireGymPermission + explicit gymId filters).
 *
 * Tenant tables have PostgreSQL Row-Level Security FORCEd on. Their policies compare each row's
 * gym_id with the transaction-local settings `app.gym_id` / `app.user_id`. When those are not set,
 * no rows are visible and no rows can be written. So tenant tables must be queried inside
 * withTenant() or withUserContext(), which open a transaction and set the context.
 *
 * `set_config(..., true)` is local to the transaction, so the context can never leak to the next
 * request that reuses the pooled connection (also safe behind PgBouncer in transaction mode).
 */

declare const tenantScoped: unique symbol;

/**
 * A transaction client with tenant context applied. Repositories of tenant tables require it, so
 * forgetting withTenant() is a compile error rather than an empty result.
 */
export type TenantDb = Prisma.TransactionClient & { readonly [tenantScoped]: true };

export interface TenantScope {
  gymId: string;
  userId: string;
}

/** Applies tenant context to a transaction that is already open (e.g. right after creating a gym). */
export async function setTenantContext(
  tx: Prisma.TransactionClient,
  scope: { gymId: string | null; userId: string | null },
): Promise<TenantDb> {
  await tx.$queryRaw`
    SELECT set_config('app.gym_id', ${scope.gymId ?? ''}, true),
           set_config('app.user_id', ${scope.userId ?? ''}, true)`;
  return tx as TenantDb;
}

/** Runs `fn` in a transaction scoped to one gym (and the calling user). */
export function withTenant<T>(scope: TenantScope, fn: (db: TenantDb) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx) => fn(await setTenantContext(tx, scope)));
}

/**
 * Runs `fn` with only the user set. Policies then expose nothing but the user's own staff rows,
 * across all gyms. Used to list "my gyms".
 */
export function withUserContext<T>(userId: string, fn: (db: TenantDb) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx) => fn(await setTenantContext(tx, { gymId: null, userId })));
}

/**
 * Runs `fn` in one gym's context without a calling user: background jobs (notification delivery,
 * reminders) acting for the gym itself.
 */
export function withSystemTenant<T>(gymId: string, fn: (db: TenantDb) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx) => fn(await setTenantContext(tx, { gymId, userId: null })));
}

/**
 * The notification worker's cross-gym context: no gym, no user, `app.worker` on. The only policy
 * that honours it is the read-only `worker_sweep` on notification_deliveries (due deliveries and
 * their gym ids). Only the worker calls this.
 */
export function withWorkerContext<T>(fn: (db: TenantDb) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.worker', 'on', true)`;
    return fn(await setTenantContext(tx, { gymId: null, userId: null }));
  });
}

/**
 * Platform billing context: no gym, no user, `app.platform` on. Only the platform_* billing
 * tables have a policy that honours it (every gym's rows). Used by the super-admin billing
 * routes (behind requirePlatformRole) and the worker's billing jobs; never by gym routes.
 */
export function withPlatformContext<T>(fn: (db: TenantDb) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.platform', 'on', true)`;
    return fn(await setTenantContext(tx, { gymId: null, userId: null }));
  });
}

/**
 * Switches an open platform transaction to one gym's context (platform access off), e.g. to
 * notify the gym's owners in the same transaction as the billing change they are told about.
 */
export async function switchToGym(tx: TenantDb, gymId: string): Promise<TenantDb> {
  await tx.$queryRaw`SELECT set_config('app.platform', '', true)`;
  return setTenantContext(tx, { gymId, userId: null });
}

/** Longest a single anonymous discovery query may run before PostgreSQL cancels it. */
export const PUBLIC_STATEMENT_TIMEOUT_MS = 3_000;

/**
 * Anonymous discovery context: no gym, no user, `app.public` on. Only the SELECT-only
 * `public_read` policies honour it: published branch listings (their hours and featured plans),
 * the active branches they describe and the active plans they show. The transaction is READ
 * ONLY, so nothing can be written whatever the code does, and each statement is cancelled
 * after PUBLIC_STATEMENT_TIMEOUT_MS.
 */
export function withPublicContext<T>(fn: (db: TenantDb) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx) => {
    // Must be the transaction's first statement.
    await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    // Anonymous callers: a slow search is cancelled rather than tying up a connection.
    await tx.$queryRaw`SELECT set_config('statement_timeout', ${String(PUBLIC_STATEMENT_TIMEOUT_MS)}, true),
                              set_config('app.public', 'on', true)`;
    return fn(await setTenantContext(tx, { gymId: null, userId: null }));
  });
}

/** Longest a single report query may run before PostgreSQL cancels it. */
export const REPORT_STATEMENT_TIMEOUT_MS = 15_000;

/**
 * Like withTenant, for reports: the transaction is READ ONLY (a report can never write, whatever
 * its SQL), each statement is cancelled after REPORT_STATEMENT_TIMEOUT_MS, and the transaction
 * may run longer than Prisma's 5-second default for interactive transactions.
 */
export function withReportTenant<T>(
  scope: TenantScope,
  fn: (db: TenantDb) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(
    async (tx) => {
      // Must be the transaction's first statement.
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      await tx.$queryRaw`SELECT set_config('statement_timeout', ${String(REPORT_STATEMENT_TIMEOUT_MS)}, true)`;
      return fn(await setTenantContext(tx, scope));
    },
    { timeout: REPORT_STATEMENT_TIMEOUT_MS * 2, maxWait: 5_000 },
  );
}

/**
 * True when the connected role is subject to Row-Level Security. A superuser or BYPASSRLS role
 * silently ignores every policy, so the server refuses to start with one in production.
 */
export async function isRowLevelSecurityEnforced(): Promise<boolean> {
  const rows = await prisma.$queryRaw<{ rolsuper: boolean; rolbypassrls: boolean }[]>`
    SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`;
  const role = rows[0];
  return role !== undefined && !role.rolsuper && !role.rolbypassrls;
}
