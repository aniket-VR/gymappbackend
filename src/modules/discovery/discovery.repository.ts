import type { TenantDb } from '../../config/tenancy.js';
import { type Amenity, type ListingAudience, Prisma } from '../../generated/prisma/client.js';
import { boundingBox, escapeLike } from './discovery.rules.js';

// Branch listings. In a gym's context (withTenant) the gym's own listings, published or not; in
// the public context (withPublicContext) only published listings, their hours and featured
// plans, the active branches they describe and the active plans they show (RLS public_read).

// ----- Gym side --------------------------------------------------------------------------------

export const listingInclude = {
  branch: {
    select: {
      id: true,
      name: true,
      addressLine1: true,
      addressLine2: true,
      city: true,
      state: true,
      postalCode: true,
      countryCode: true,
      timezone: true,
      isActive: true,
    },
  },
  gym: { select: { id: true, name: true, status: true } },
  hours: { orderBy: [{ weekday: 'asc' }, { opensMinute: 'asc' }] },
  plans: {
    include: {
      plan: {
        select: {
          id: true,
          name: true,
          description: true,
          status: true,
          durationValue: true,
          durationUnit: true,
          pricePaise: true,
          admissionFeePaise: true,
          sessionLimit: true,
          ptSessionsIncluded: true,
          sortOrder: true,
        },
      },
    },
  },
} as const satisfies Prisma.BranchListingInclude;

export type ListingRow = Prisma.BranchListingGetPayload<{ include: typeof listingInclude }>;

export function findListingByBranch(db: TenantDb, gymId: string, branchId: string) {
  return db.branchListing.findUnique({
    where: { gymId_branchId: { gymId, branchId } },
    include: listingInclude,
  });
}

/** Locks the listing row of a branch (saves and publishing race each other). */
export async function lockListing(db: TenantDb, gymId: string, branchId: string): Promise<void> {
  await db.$queryRaw`
    SELECT id FROM branch_listings
    WHERE gym_id = ${gymId}::uuid AND branch_id = ${branchId}::uuid FOR UPDATE`;
}

/** ACTIVE plans of the gym, among `planIds`, that may be sold at `branchId`. */
export async function findPlansValidAtBranch(
  db: TenantDb,
  gymId: string,
  branchId: string,
  planIds: string[],
): Promise<string[]> {
  if (planIds.length === 0) return [];
  const rows = await db.membershipPlan.findMany({
    where: {
      gymId,
      id: { in: planIds },
      status: 'ACTIVE',
      OR: [{ branches: { none: {} } }, { branches: { some: { branchId } } }],
    },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

export interface ListingFields {
  slug: string;
  headline: string | null;
  description: string | null;
  locality: string | null;
  amenities: Amenity[];
  audience: ListingAudience;
  contactPhone: string | null;
  contactEmail: string | null;
  websiteUrl: string | null;
  photoUrls: string[];
  latitude: number | null;
  longitude: number | null;
  updatedById: string;
}

export async function saveListing(
  db: TenantDb,
  gymId: string,
  branchId: string,
  fields: ListingFields,
  hours: { weekday: number; opensMinute: number; closesMinute: number }[],
  planIds: string[],
): Promise<void> {
  const listing = await db.branchListing.upsert({
    where: { gymId_branchId: { gymId, branchId } },
    create: { ...fields, gymId, branchId },
    update: fields,
    select: { id: true },
  });
  // Replaced as a whole: what was sent is the new list.
  await db.branchListingHours.deleteMany({ where: { gymId, listingId: listing.id } });
  if (hours.length > 0) {
    await db.branchListingHours.createMany({
      data: hours.map((h) => ({ ...h, gymId, listingId: listing.id })),
    });
  }
  await db.branchListingPlan.deleteMany({ where: { gymId, listingId: listing.id } });
  if (planIds.length > 0) {
    await db.branchListingPlan.createMany({
      data: planIds.map((planId) => ({ gymId, listingId: listing.id, planId })),
    });
  }
}

export function setPublished(db: TenantDb, gymId: string, branchId: string, published: boolean) {
  return db.branchListing.update({
    where: { gymId_branchId: { gymId, branchId } },
    data: published ? { isPublished: true, publishedAt: new Date() } : { isPublished: false },
  });
}

// ----- Public side -------------------------------------------------------------------------------

/** One published listing by its slug (public context), with what its page shows. */
export function findPublishedListing(db: TenantDb, slug: string) {
  return db.branchListing.findFirst({
    // Every relation filtered here as well as by RLS, so a hidden row never breaks the include.
    where: { slug, isPublished: true, branch: { isActive: true }, gym: { status: 'ACTIVE' } },
    include: {
      ...listingInclude,
      plans: { ...listingInclude.plans, where: { plan: { status: 'ACTIVE' } } },
    },
  });
}

export interface SearchFilter {
  q?: string | undefined;
  city?: string | undefined;
  near?: { lat: number; lng: number; radiusKm: number } | undefined;
  amenities?: string[] | undefined;
  audience?: string | undefined;
  openNow: boolean;
  minPricePaise?: number | undefined;
  maxPricePaise?: number | undefined;
  now: Date;
  skip: number;
  take: number;
}

export interface SearchRow {
  slug: string;
  gym_name: string;
  branch_name: string;
  headline: string | null;
  locality: string | null;
  city: string;
  state: string;
  amenities: string[];
  audience: string;
  latitude: number | null;
  longitude: number | null;
  cover_photo_url: string | null;
  price_from_paise: number | null;
  open_now: boolean;
  distance_km: number | null;
}

/**
 * Published listings matching the filter, nearest first for a "near me" search (a bounding box
 * narrows it down, then the exact great-circle distance), otherwise most recently published.
 * Runs in the public context: RLS hides everything else even if a condition were missing.
 */
export async function searchListings(
  db: TenantDb,
  filter: SearchFilter,
): Promise<{ items: SearchRow[]; total: number }> {
  const conditions: Prisma.Sql[] = [
    Prisma.sql`bl.is_published`,
    Prisma.sql`b.is_active`,
    Prisma.sql`g.status = 'ACTIVE'`,
  ];
  if (filter.q) {
    const pattern = `%${escapeLike(filter.q)}%`;
    conditions.push(Prisma.sql`(g.name ILIKE ${pattern} OR b.name ILIKE ${pattern}
      OR bl.locality ILIKE ${pattern} OR bl.headline ILIKE ${pattern})`);
  }
  if (filter.city) conditions.push(Prisma.sql`lower(b.city) = lower(${filter.city})`);
  if (filter.amenities && filter.amenities.length > 0) {
    conditions.push(Prisma.sql`bl.amenities @> ${filter.amenities}::text[]::amenity[]`);
  }
  if (filter.audience) {
    conditions.push(Prisma.sql`bl.audience = ${filter.audience}::listing_audience`);
  }
  if (filter.minPricePaise !== undefined || filter.maxPricePaise !== undefined) {
    const min = filter.minPricePaise ?? 0;
    const max = filter.maxPricePaise ?? 2_147_483_647;
    conditions.push(Prisma.sql`EXISTS (
      SELECT 1 FROM branch_listing_plans lp
      JOIN membership_plans mp ON mp.id = lp.plan_id AND mp.gym_id = lp.gym_id
      WHERE lp.listing_id = bl.id AND lp.gym_id = bl.gym_id AND mp.status = 'ACTIVE'
        AND mp.price_paise BETWEEN ${min}::int AND ${max}::int)`);
  }

  let distance = Prisma.sql`NULL::float8`;
  if (filter.near) {
    const { lat, lng, radiusKm } = filter.near;
    const box = boundingBox(lat, lng, radiusKm);
    distance = Prisma.sql`(2 * 6371.0088 * asin(least(1, sqrt(
      power(sin(radians(bl.latitude - ${lat}::float8) / 2), 2)
      + cos(radians(${lat}::float8)) * cos(radians(bl.latitude))
        * power(sin(radians(bl.longitude - ${lng}::float8) / 2), 2)))))`;
    conditions.push(Prisma.sql`bl.latitude BETWEEN ${box.minLat}::float8 AND ${box.maxLat}::float8
      AND bl.longitude BETWEEN ${box.minLng}::float8 AND ${box.maxLng}::float8`);
    conditions.push(Prisma.sql`${distance} <= ${radiusKm}::float8`);
  }

  // Open at `now` in the branch's own time zone.
  const openNow = Prisma.sql`EXISTS (
    SELECT 1 FROM branch_listing_hours h
    WHERE h.listing_id = bl.id AND h.gym_id = bl.gym_id
      AND h.weekday = extract(isodow FROM ln.local_now)::int
      AND h.opens_minute <= ln.local_minute AND ln.local_minute < h.closes_minute)`;
  if (filter.openNow) conditions.push(openNow);

  const from = Prisma.sql`
    FROM branch_listings bl
    JOIN gym_branches b ON b.id = bl.branch_id AND b.gym_id = bl.gym_id
    JOIN gyms g ON g.id = bl.gym_id
    CROSS JOIN LATERAL (
      SELECT t AS local_now, (extract(hour FROM t) * 60 + extract(minute FROM t))::int AS local_minute
      FROM (SELECT ${filter.now}::timestamptz AT TIME ZONE b.timezone AS t) AS x
    ) AS ln
    WHERE ${Prisma.join(conditions, ' AND ')}`;

  const order = filter.near
    ? Prisma.sql`ORDER BY distance_km ASC, bl.id`
    : Prisma.sql`ORDER BY bl.published_at DESC, bl.id`;

  // One after the other: a transaction's connection runs one query at a time.
  const items = await db.$queryRaw<SearchRow[]>`
    SELECT bl.slug, g.name AS gym_name, b.name AS branch_name, bl.headline, bl.locality,
           b.city, b.state, bl.amenities::text[] AS amenities, bl.audience::text AS audience,
           bl.latitude, bl.longitude, bl.photo_urls[1] AS cover_photo_url,
           (SELECT min(mp.price_paise) FROM branch_listing_plans lp
              JOIN membership_plans mp ON mp.id = lp.plan_id AND mp.gym_id = lp.gym_id
             WHERE lp.listing_id = bl.id AND lp.gym_id = bl.gym_id AND mp.status = 'ACTIVE'
           ) AS price_from_paise,
           ${openNow} AS open_now,
           ${distance} AS distance_km
    ${from}
    ${order}
    LIMIT ${filter.take} OFFSET ${filter.skip}`;
  const counted = await db.$queryRaw<{ total: number }[]>`SELECT count(*)::int AS total ${from}`;
  return { items, total: counted[0]?.total ?? 0 };
}

/** Cities with at least one published listing, and how many. */
export function listCities(db: TenantDb) {
  return db.$queryRaw<{ city: string; state: string; listings: number }[]>`
    SELECT min(b.city) AS city, min(b.state) AS state, count(*)::int AS listings
    FROM branch_listings bl
    JOIN gym_branches b ON b.id = bl.branch_id AND b.gym_id = bl.gym_id
    JOIN gyms g ON g.id = bl.gym_id
    WHERE bl.is_published AND b.is_active AND g.status = 'ACTIVE'
    GROUP BY lower(b.city), lower(b.state)
    ORDER BY listings DESC, city
    LIMIT 500`;
}
