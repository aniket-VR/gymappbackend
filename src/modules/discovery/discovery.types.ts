import { paginationMetaSchema } from '../../utils/pagination.js';
import { z } from '../../utils/zod.js';
import type { ListingRow, SearchRow } from './discovery.repository.js';
import { formatTime, isOpenAt, sortHours } from './discovery.rules.js';
import { amenitySchema, listingAudienceSchema } from './discovery.validation.js';

// What discovery shows. The public shapes carry only what an owner chose to publish, the
// branch's address, and the featured plans' public terms: never staff, members or figures.

const hoursSchema = z
  .object({ weekday: z.number().int(), opens: z.string(), closes: z.string() })
  .openapi('ListingHours', { description: 'Local time; closes 24:00 = midnight.' });

const publicPlanSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    description: z.string().nullable(),
    durationValue: z.number().int(),
    durationUnit: z.enum(['DAY', 'MONTH']),
    pricePaise: z.number().int().openapi({ description: 'GST included.' }),
    admissionFeePaise: z.number().int(),
    sessionLimit: z.number().int().nullable(),
    ptSessionsIncluded: z.number().int(),
  })
  .openapi('ListingPlan');

const addressSchema = z.object({
  line1: z.string(),
  line2: z.string().nullable(),
  locality: z.string().nullable(),
  city: z.string(),
  state: z.string(),
  postalCode: z.string(),
  countryCode: z.string(),
});

const location = z.object({ latitude: z.number(), longitude: z.number() }).nullable();

export const publicListingSchema = z
  .object({
    slug: z.string(),
    gymName: z.string(),
    branchName: z.string(),
    headline: z.string().nullable(),
    description: z.string().nullable(),
    amenities: z.array(amenitySchema),
    audience: listingAudienceSchema,
    address: addressSchema,
    location,
    timezone: z.string(),
    hours: z.array(hoursSchema),
    openNow: z.boolean(),
    contact: z.object({
      phone: z.string().nullable(),
      email: z.string().nullable(),
      websiteUrl: z.string().nullable(),
    }),
    photoUrls: z.array(z.string()),
    plans: z.array(publicPlanSchema),
    publishedAt: z.iso.datetime().nullable(),
  })
  .openapi('PublicListing');

export const listingSummarySchema = z
  .object({
    slug: z.string(),
    gymName: z.string(),
    branchName: z.string(),
    headline: z.string().nullable(),
    locality: z.string().nullable(),
    city: z.string(),
    state: z.string(),
    amenities: z.array(amenitySchema),
    audience: listingAudienceSchema,
    location,
    coverPhotoUrl: z.string().nullable(),
    priceFromPaise: z.number().int().nullable().openapi({
      description: 'Cheapest featured plan; null when none is shown.',
    }),
    openNow: z.boolean(),
    distanceKm: z.number().nullable().openapi({ description: 'Near-me searches only.' }),
  })
  .openapi('ListingSummary');

/** The owner's view: the public page plus whether it is published, and plan statuses. */
export const listingSchema = publicListingSchema
  .extend({
    id: z.uuid(),
    branchId: z.uuid(),
    isPublished: z.boolean(),
    branchActive: z.boolean(),
    plans: z.array(publicPlanSchema.extend({ status: z.enum(['ACTIVE', 'ARCHIVED']) })),
    updatedAt: z.iso.datetime(),
  })
  .openapi('BranchListing');

export const citySchema = z
  .object({ city: z.string(), state: z.string(), listings: z.number().int() })
  .openapi('DiscoveryCity');

export type PublicListingData = z.infer<typeof publicListingSchema>;
export type ListingSummaryData = z.infer<typeof listingSummarySchema>;
export type ListingData = z.infer<typeof listingSchema>;
export type CityData = z.infer<typeof citySchema>;

type PlanRow = ListingRow['plans'][number]['plan'];

const toPlan = (plan: PlanRow) => ({
  id: plan.id,
  name: plan.name,
  description: plan.description,
  durationValue: plan.durationValue,
  durationUnit: plan.durationUnit,
  pricePaise: plan.pricePaise,
  admissionFeePaise: plan.admissionFeePaise,
  sessionLimit: plan.sessionLimit,
  ptSessionsIncluded: plan.ptSessionsIncluded,
});

const sortedPlans = (row: ListingRow) =>
  row.plans
    .map((p) => p.plan)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.pricePaise - b.pricePaise);

export function toPublicListingData(row: ListingRow, now: Date): PublicListingData {
  const hours = sortHours(row.hours);
  return {
    slug: row.slug,
    gymName: row.gym.name,
    branchName: row.branch.name,
    headline: row.headline,
    description: row.description,
    amenities: row.amenities,
    audience: row.audience,
    address: {
      line1: row.branch.addressLine1,
      line2: row.branch.addressLine2,
      locality: row.locality,
      city: row.branch.city,
      state: row.branch.state,
      postalCode: row.branch.postalCode,
      countryCode: row.branch.countryCode,
    },
    location:
      row.latitude !== null && row.longitude !== null
        ? { latitude: row.latitude, longitude: row.longitude }
        : null,
    timezone: row.branch.timezone,
    hours: hours.map((h) => ({
      weekday: h.weekday,
      opens: formatTime(h.opensMinute),
      closes: formatTime(h.closesMinute),
    })),
    openNow: isOpenAt(hours, row.branch.timezone, now),
    contact: { phone: row.contactPhone, email: row.contactEmail, websiteUrl: row.websiteUrl },
    photoUrls: row.photoUrls,
    plans: sortedPlans(row).map(toPlan),
    publishedAt: row.publishedAt?.toISOString() ?? null,
  };
}

export function toListingData(row: ListingRow, now: Date): ListingData {
  return {
    ...toPublicListingData(row, now),
    id: row.id,
    branchId: row.branchId,
    isPublished: row.isPublished,
    branchActive: row.branch.isActive,
    plans: sortedPlans(row).map((plan) => ({ ...toPlan(plan), status: plan.status })),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toListingSummaryData(row: SearchRow): ListingSummaryData {
  return {
    slug: row.slug,
    gymName: row.gym_name,
    branchName: row.branch_name,
    headline: row.headline,
    locality: row.locality,
    city: row.city,
    state: row.state,
    amenities: row.amenities as ListingSummaryData['amenities'],
    audience: row.audience as ListingSummaryData['audience'],
    location:
      row.latitude !== null && row.longitude !== null
        ? { latitude: row.latitude, longitude: row.longitude }
        : null,
    coverPhotoUrl: row.cover_photo_url,
    priceFromPaise: row.price_from_paise,
    openNow: row.open_now,
    distanceKm: row.distance_km === null ? null : Math.round(row.distance_km * 100) / 100,
  };
}

export const responses = {
  listing: z.object({ data: listingSchema }),
  publicListing: z.object({ data: publicListingSchema }),
  search: z.object({ data: z.array(listingSummarySchema), meta: paginationMetaSchema }),
  cities: z.object({ data: z.array(citySchema) }),
};
