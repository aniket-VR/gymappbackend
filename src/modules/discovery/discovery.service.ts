import { withPublicContext } from '../../config/tenancy.js';
import { NotFoundError } from '../../utils/errors.js';
import { type PaginationMeta, toSkipTake } from '../../utils/pagination.js';
import * as repository from './discovery.repository.js';
import {
  type CityData,
  type ListingSummaryData,
  type PublicListingData,
  toListingSummaryData,
  toPublicListingData,
} from './discovery.types.js';
import type { SearchListingsQuery } from './discovery.validation.js';

// Public gym discovery (no login). Every query runs in the public context, a read-only
// transaction in which RLS shows published listings and nothing else of any gym.

export const publicListingNotFound = () =>
  new NotFoundError('Listing not found', 'LISTING_NOT_FOUND');

export async function searchListings(
  query: SearchListingsQuery,
  now: Date = new Date(),
): Promise<{ data: ListingSummaryData[]; meta: PaginationMeta }> {
  const { items, total } = await withPublicContext((db) =>
    repository.searchListings(db, {
      q: query.q,
      city: query.city,
      near:
        query.lat !== undefined && query.lng !== undefined
          ? { lat: query.lat, lng: query.lng, radiusKm: query.radiusKm }
          : undefined,
      amenities: query.amenities,
      audience: query.audience,
      openNow: query.openNow,
      minPricePaise: query.minPricePaise,
      maxPricePaise: query.maxPricePaise,
      now,
      ...toSkipTake(query),
    }),
  );
  return {
    data: items.map(toListingSummaryData),
    meta: { page: query.page, pageSize: query.pageSize, total },
  };
}

export async function getListing(slug: string, now: Date = new Date()): Promise<PublicListingData> {
  const listing = await withPublicContext((db) => repository.findPublishedListing(db, slug));
  if (!listing) throw publicListingNotFound();
  return toPublicListingData(listing, now);
}

export async function listCities(): Promise<CityData[]> {
  return withPublicContext((db) => repository.listCities(db));
}
