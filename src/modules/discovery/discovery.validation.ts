import { paginationQuery } from '../../utils/pagination.js';
import { z } from '../../utils/zod.js';
import { emailField, fullNameField, phoneField } from '../users/users.validation.js';
import {
  AMENITIES,
  findOverlap,
  LISTING_AUDIENCES,
  MAX_FEATURED_PLANS,
  MAX_HOURS_INTERVALS,
  MAX_PHOTOS,
  MAX_RADIUS_KM,
  parseTime,
} from './discovery.rules.js';

export const amenitySchema = z.enum(AMENITIES).openapi('Amenity');
export const listingAudienceSchema = z.enum(LISTING_AUDIENCES).openapi('ListingAudience', {
  description: 'Who the branch admits.',
});

const calendarDate = z.iso.date().openapi({ example: '2026-04-01', description: 'YYYY-MM-DD' });

export const listingSlugField = z
  .string()
  .trim()
  .toLowerCase()
  .min(3)
  .max(80)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'may contain only a-z, 0-9 and single hyphens')
  .openapi({ example: 'iron-temple-kothrud' });

/** https only: the page is shown to the public, so no http, javascript: or data: links. */
const httpsUrl = z
  .string()
  .trim()
  .max(500)
  .pipe(z.url({ protocol: /^https$/, error: 'must be an https:// URL' }))
  .refine((value) => !new URL(value).username && !new URL(value).password, {
    message: 'must not contain credentials',
  });

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((v) => (v ? v : null));

const hoursIntervalSchema = z
  .object({
    weekday: z.number().int().min(1).max(7).openapi({ description: 'Monday 1 ... Sunday 7.' }),
    opens: z.string().openapi({ example: '06:00', description: 'HH:MM, local time.' }),
    closes: z
      .string()
      .openapi({ example: '22:00', description: 'HH:MM, local time; 24:00 = midnight.' }),
  })
  .strict()
  .openapi('ListingHoursInterval');

/** "HH:MM" pairs -> minutes, rejecting bad times, empty intervals and overlaps on a weekday. */
const hoursSchema = z
  .array(hoursIntervalSchema)
  .max(MAX_HOURS_INTERVALS)
  .transform((hours, ctx) => {
    const parsed = hours.map((h, i) => {
      const opensMinute = parseTime(h.opens, { closing: false });
      const closesMinute = parseTime(h.closes, { closing: true });
      if (opensMinute === null) {
        ctx.addIssue({
          code: 'custom',
          path: [i, 'opens'],
          message: 'must be HH:MM (00:00-23:59)',
        });
      }
      if (closesMinute === null) {
        ctx.addIssue({
          code: 'custom',
          path: [i, 'closes'],
          message: 'must be HH:MM (up to 24:00)',
        });
      }
      if (opensMinute !== null && closesMinute !== null && closesMinute <= opensMinute) {
        ctx.addIssue({
          code: 'custom',
          path: [i, 'closes'],
          message: 'must be after the opening time (split overnight hours over two days)',
        });
      }
      return { weekday: h.weekday, opensMinute: opensMinute ?? 0, closesMinute: closesMinute ?? 0 };
    });
    const overlap = findOverlap(parsed);
    if (overlap) {
      ctx.addIssue({
        code: 'custom',
        path: [overlap[1]],
        message: `overlaps interval ${overlap[0]} on the same weekday`,
      });
    }
    return parsed;
  });

const uniqueArray = <T extends z.ZodType>(item: T, max: number) =>
  z
    .array(item)
    .max(max)
    .refine((values) => new Set(values).size === values.length, 'must not repeat values');

export const listingParamsSchema = z.object({ gymId: z.uuid(), branchId: z.uuid() });

/**
 * The whole draft of a listing (PUT replaces it). A published listing changes as soon as it is
 * saved; unpublish first to work on it privately.
 */
export const saveListingBodySchema = z
  .object({
    slug: listingSlugField.optional().openapi({
      description: 'Public URL handle. Generated from the gym and branch names when omitted.',
    }),
    headline: optionalText(120).openapi({ example: 'Strength gym with certified coaches' }),
    description: optionalText(2000).openapi({ description: 'Required to publish.' }),
    locality: optionalText(100).openapi({ example: 'Kothrud' }),
    amenities: uniqueArray(amenitySchema, AMENITIES.length).default([]),
    audience: listingAudienceSchema.default('ALL'),
    contactPhone: phoneField.nullable().optional(),
    contactEmail: emailField.nullable().optional(),
    websiteUrl: httpsUrl.nullable().optional(),
    photoUrls: uniqueArray(httpsUrl, MAX_PHOTOS)
      .default([])
      .openapi({ description: `Up to ${MAX_PHOTOS} https photo URLs (hosted elsewhere).` }),
    location: z
      .object({
        latitude: z.number().min(-90).max(90),
        longitude: z.number().min(-180).max(180),
      })
      .strict()
      .nullable()
      .optional()
      .openapi({ description: 'Map pin (WGS84). Needed to appear in "near me" searches.' }),
    hours: hoursSchema.default([]).openapi({
      description: 'Opening hours. Several intervals a day are allowed (e.g. a lunch break).',
    }),
    featuredPlanIds: uniqueArray(z.uuid(), MAX_FEATURED_PLANS).default([]).openapi({
      description: 'ACTIVE plans valid at this branch, shown with their prices.',
    }),
  })
  .strict()
  .openapi('SaveListingRequest');

// ----- Public discovery -----------------------------------------------------------------------

const commaList = <T extends z.ZodType<unknown, string>>(item: T, max: number) =>
  z
    .string()
    .trim()
    .max(1000)
    .transform((value) =>
      value
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean),
    )
    .pipe(z.array(item).max(max));

export const searchListingsQuerySchema = z
  .object({
    q: z.string().trim().min(2).max(100).optional().openapi({
      description: 'Words in the gym or branch name, locality or headline.',
    }),
    city: z.string().trim().min(1).max(100).optional().openapi({ example: 'Pune' }),
    lat: z.coerce.number().min(-90).max(90).optional(),
    lng: z.coerce.number().min(-180).max(180).optional(),
    radiusKm: z.coerce
      .number()
      .positive()
      .max(MAX_RADIUS_KM)
      .default(10)
      .openapi({
        description: `With lat and lng: search within this distance (max ${MAX_RADIUS_KM}).`,
      }),
    amenities: commaList(amenitySchema, AMENITIES.length).optional().openapi({
      type: 'string',
      example: 'PARKING,SHOWERS',
      description: 'Comma-separated; branches must have all of them.',
    }),
    audience: listingAudienceSchema.optional(),
    openNow: z
      .enum(['true', 'false'])
      .optional()
      .transform((v) => v === 'true')
      .openapi({ description: 'Only branches open right now (their local time).' }),
    minPricePaise: z.coerce.number().int().min(0).optional(),
    maxPricePaise: z.coerce.number().int().min(0).optional().openapi({
      description: 'With minPricePaise: branches showing at least one plan in this price range.',
    }),
    page: paginationQuery.page,
    pageSize: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict()
  .refine((q) => (q.lat === undefined) === (q.lng === undefined), {
    message: 'lat and lng go together',
    path: ['lat'],
  })
  .refine(
    (q) =>
      q.minPricePaise === undefined ||
      q.maxPricePaise === undefined ||
      q.minPricePaise <= q.maxPricePaise,
    { message: 'must not be above maxPricePaise', path: ['minPricePaise'] },
  );

export const listingSlugParamsSchema = z.object({ slug: listingSlugField });

export const listCitiesQuerySchema = z.object({}).strict();

export const createEnquiryBodySchema = z
  .object({
    kind: z.enum(['ENQUIRY', 'TRIAL_VISIT']).default('ENQUIRY').openapi('LeadKind', {
      description: 'TRIAL_VISIT asks for a free trial visit on preferredDate.',
    }),
    fullName: fullNameField.refine((v) => v.length >= 2, 'must be at least 2 characters'),
    phone: phoneField,
    email: emailField.optional(),
    message: z.string().trim().max(1000).optional(),
    preferredDate: calendarDate.optional().openapi({
      description: "TRIAL_VISIT: the day to visit (branch's local date), today to 60 days ahead.",
    }),
  })
  .strict()
  .refine((body) => body.kind !== 'TRIAL_VISIT' || body.preferredDate !== undefined, {
    message: 'is required for a trial visit',
    path: ['preferredDate'],
  })
  .openapi('CreateEnquiryRequest');

export type SaveListingBody = z.infer<typeof saveListingBodySchema>;
export type SearchListingsQuery = z.infer<typeof searchListingsQuerySchema>;
export type CreateEnquiryBody = z.infer<typeof createEnquiryBodySchema>;
