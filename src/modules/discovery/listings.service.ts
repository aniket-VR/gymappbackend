import { logger } from '../../config/logger.js';
import { type TenantDb, withTenant } from '../../config/tenancy.js';
import { Prisma } from '../../generated/prisma/client.js';
import { canAccessBranch, type TenantContext } from '../../middlewares/requireGymPermission.js';
import { BadRequestError, ConflictError, NotFoundError } from '../../utils/errors.js';
import { findBranch } from '../gyms/branches.repository.js';
import * as repository from './discovery.repository.js';
import { generateListingSlug } from './discovery.rules.js';
import { type ListingData, toListingData } from './discovery.types.js';
import type { SaveListingBody } from './discovery.validation.js';

// A branch's public listing, managed by OWNER and MANAGER (listings:manage) under
// /gyms/:gymId/branches/:branchId/listing. Nothing is public until it is published.

export const listingNotFound = () =>
  new NotFoundError('This branch has no listing yet', 'LISTING_NOT_FOUND');
const branchNotFound = () => new NotFoundError('Branch not found', 'BRANCH_NOT_FOUND');
const slugTaken = () =>
  new ConflictError('This listing URL is already taken', 'LISTING_SLUG_TAKEN');
const descriptionRequired = () =>
  new BadRequestError('A published listing needs a description', 'LISTING_DESCRIPTION_REQUIRED');

async function loadBranch(db: TenantDb, tenant: TenantContext, branchId: string) {
  const branch = await findBranch(db, tenant.gymId, branchId);
  if (!branch) throw branchNotFound();
  return branch;
}

async function reload(db: TenantDb, gymId: string, branchId: string): Promise<ListingData> {
  const listing = await repository.findListingByBranch(db, gymId, branchId);
  if (!listing) throw listingNotFound();
  return toListingData(listing, new Date());
}

/** The only unique column a save can collide on with another gym's row (invisible under RLS). */
function isSlugClash(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

export async function getListing(tenant: TenantContext, branchId: string): Promise<ListingData> {
  if (!canAccessBranch(tenant, branchId)) throw branchNotFound();
  return withTenant(tenant, async (db) => {
    await loadBranch(db, tenant, branchId);
    return reload(db, tenant.gymId, branchId);
  });
}

/** Creates or replaces the branch's listing (the whole draft). */
export async function saveListing(
  tenant: TenantContext,
  branchId: string,
  input: SaveListingBody,
): Promise<ListingData> {
  if (!canAccessBranch(tenant, branchId)) throw branchNotFound();
  try {
    const listing = await withTenant(tenant, async (db) => {
      const branch = await loadBranch(db, tenant, branchId);
      await repository.lockListing(db, tenant.gymId, branchId);
      const existing = await repository.findListingByBranch(db, tenant.gymId, branchId);
      if (existing?.isPublished && !input.description) throw descriptionRequired();

      const valid = new Set(
        await repository.findPlansValidAtBranch(db, tenant.gymId, branchId, input.featuredPlanIds),
      );
      const invalid = input.featuredPlanIds.filter((id) => !valid.has(id));
      if (invalid.length > 0) {
        throw new BadRequestError(
          'Only ACTIVE plans of this gym that are sold at this branch can be featured',
          'INVALID_PLAN',
          invalid.map((planId) => ({ planId })),
        );
      }

      let slug = input.slug ?? existing?.slug;
      if (!slug) {
        // gyms has no RLS: the platform-level tenant list.
        const gym = await db.gym.findUniqueOrThrow({
          where: { id: tenant.gymId },
          select: { name: true },
        });
        slug = generateListingSlug(gym.name, branch.name);
      }
      await repository.saveListing(
        db,
        tenant.gymId,
        branchId,
        {
          slug,
          headline: input.headline,
          description: input.description,
          locality: input.locality,
          amenities: input.amenities,
          audience: input.audience,
          contactPhone: input.contactPhone ?? null,
          contactEmail: input.contactEmail ?? null,
          websiteUrl: input.websiteUrl ?? null,
          photoUrls: input.photoUrls,
          latitude: input.location?.latitude ?? null,
          longitude: input.location?.longitude ?? null,
          updatedById: tenant.userId,
        },
        input.hours,
        input.featuredPlanIds,
      );
      return reload(db, tenant.gymId, branchId);
    });
    return listing;
  } catch (error) {
    if (isSlugClash(error)) throw slugTaken();
    throw error;
  }
}

async function setPublished(
  tenant: TenantContext,
  branchId: string,
  published: boolean,
): Promise<ListingData> {
  if (!canAccessBranch(tenant, branchId)) throw branchNotFound();
  const listing = await withTenant(tenant, async (db) => {
    const branch = await loadBranch(db, tenant, branchId);
    await repository.lockListing(db, tenant.gymId, branchId);
    const existing = await repository.findListingByBranch(db, tenant.gymId, branchId);
    if (!existing) throw listingNotFound();
    if (published) {
      if (!existing.description) throw descriptionRequired();
      if (!branch.isActive) {
        throw new ConflictError('An inactive branch cannot be published', 'BRANCH_INACTIVE');
      }
    }
    if (existing.isPublished !== published) {
      await repository.setPublished(db, tenant.gymId, branchId, published);
    }
    return reload(db, tenant.gymId, branchId);
  });
  logger.info(
    { audit: true, gymId: tenant.gymId, userId: tenant.userId, branchId, published },
    published ? 'Branch listing published' : 'Branch listing unpublished',
  );
  return listing;
}

export const publishListing = (tenant: TenantContext, branchId: string) =>
  setPublished(tenant, branchId, true);
export const unpublishListing = (tenant: TenantContext, branchId: string) =>
  setPublished(tenant, branchId, false);
