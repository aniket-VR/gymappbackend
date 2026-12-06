import { randomBytes } from 'node:crypto';
import type { Amenity, ListingAudience } from '../../generated/prisma/client.js';

// Pure rules of gym discovery: opening hours, "open now", listing slugs and distances.

export const MINUTES_PER_DAY = 1440;
/** Longest "near me" radius, in kilometres. */
export const MAX_RADIUS_KM = 50;
/** Mean Earth radius (km), for the haversine distance. */
const EARTH_RADIUS_KM = 6371.0088;
/** Kilometres per degree of latitude (and of longitude at the equator). */
const KM_PER_DEGREE = 111.045;

export interface HoursInterval {
  /** ISO weekday: Monday 1 ... Sunday 7. */
  weekday: number;
  /** Minutes after local midnight; `closesMinute` is exclusive (1440 = end of the day). */
  opensMinute: number;
  closesMinute: number;
}

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** "06:30" -> 390. "24:00" is allowed only as a closing time (end of the day). */
export function parseTime(value: string, { closing }: { closing: boolean }): number | null {
  if (closing && value === '24:00') return MINUTES_PER_DAY;
  const match = HHMM.exec(value);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

/** 390 -> "06:30"; 1440 -> "24:00". */
export function formatTime(minute: number): string {
  const hours = Math.floor(minute / 60);
  const minutes = minute % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

/** Indexes (into `hours`) of the first pair of intervals that overlap on the same weekday. */
export function findOverlap(hours: readonly HoursInterval[]): [number, number] | null {
  for (let i = 0; i < hours.length; i += 1) {
    for (let j = i + 1; j < hours.length; j += 1) {
      const a = hours[i];
      const b = hours[j];
      if (
        a &&
        b &&
        a.weekday === b.weekday &&
        a.opensMinute < b.closesMinute &&
        b.opensMinute < a.closesMinute
      ) {
        return [i, j];
      }
    }
  }
  return null;
}

/** Sorted by weekday, then opening time. */
export function sortHours<T extends HoursInterval>(hours: readonly T[]): T[] {
  return [...hours].sort((a, b) => a.weekday - b.weekday || a.opensMinute - b.opensMinute);
}

const WEEKDAYS: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

/** ISO weekday and minute of the day at `now` in a time zone. */
export function localWeekdayMinute(
  timeZone: string,
  now: Date,
): { weekday: number; minute: number } {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const weekday = WEEKDAYS[part('weekday')];
  if (weekday === undefined) throw new Error(`Unexpected weekday for ${timeZone}`);
  return { weekday, minute: Number(part('hour')) * 60 + Number(part('minute')) };
}

/** Whether the branch is open at `now` (its local time). No hours published = not known open. */
export function isOpenAt(hours: readonly HoursInterval[], timeZone: string, now: Date): boolean {
  const { weekday, minute } = localWeekdayMinute(timeZone, now);
  return hours.some(
    (h) => h.weekday === weekday && h.opensMinute <= minute && minute < h.closesMinute,
  );
}

/** "Iron Temple", "Kothrud" -> "iron-temple-kothrud-3f9k2" (suffix keeps generated ones unique). */
export function generateListingSlug(gymName: string, branchName: string): string {
  const base = `${gymName} ${branchName}`
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
  const suffix = randomBytes(4).toString('hex').slice(0, 5);
  return base.length >= 2 ? `${base}-${suffix}` : `gym-${suffix}`;
}

export interface BoundingBox {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
}

/**
 * A latitude/longitude box that contains every point within `radiusKm` of the centre, for an
 * index-friendly first filter (the exact distance is checked afterwards). Near the poles, or
 * when the box would cross the antimeridian, longitude is left unbounded.
 */
export function boundingBox(lat: number, lng: number, radiusKm: number): BoundingBox {
  const dLat = radiusKm / KM_PER_DEGREE;
  const minLat = Math.max(-90, lat - dLat);
  const maxLat = Math.min(90, lat + dLat);
  // Longitude degrees shrink with cos(latitude); use the widest latitude the box reaches.
  const cos = Math.cos((Math.max(Math.abs(minLat), Math.abs(maxLat)) * Math.PI) / 180);
  if (cos < 0.01) return { minLat, maxLat, minLng: -180, maxLng: 180 };
  const dLng = radiusKm / (KM_PER_DEGREE * cos);
  if (lng - dLng < -180 || lng + dLng > 180) return { minLat, maxLat, minLng: -180, maxLng: 180 };
  return { minLat, maxLat, minLng: lng - dLng, maxLng: lng + dLng };
}

/** Great-circle distance in kilometres. */
export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLng = rad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Escapes LIKE wildcards so user text is matched literally. */
export function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** Every amenity a listing can show (mirrors the `amenity` enum). */
export const AMENITIES = [
  'AIR_CONDITIONING',
  'PARKING',
  'SHOWERS',
  'LOCKERS',
  'CHANGING_ROOMS',
  'CARDIO',
  'FREE_WEIGHTS',
  'MACHINES',
  'PERSONAL_TRAINING',
  'GROUP_CLASSES',
  'YOGA',
  'ZUMBA',
  'CROSSFIT',
  'MARTIAL_ARTS',
  'SWIMMING_POOL',
  'SAUNA',
  'STEAM_ROOM',
  'CAFE',
  'WIFI',
  'DRINKING_WATER',
  'WHEELCHAIR_ACCESS',
] as const satisfies readonly Amenity[];

export const LISTING_AUDIENCES = [
  'ALL',
  'WOMEN_ONLY',
  'MEN_ONLY',
] as const satisfies readonly ListingAudience[];

/** Seconds browsers and CDNs may reuse a public discovery response. */
export const DISCOVERY_CACHE_SECONDS = 60;

/** Photos and featured plans a listing may show. */
export const MAX_PHOTOS = 10;
export const MAX_FEATURED_PLANS = 10;
/** Opening-hours intervals per listing (three a day). */
export const MAX_HOURS_INTERVALS = 21;
/** How far ahead a free trial visit can be asked for (days, branch's local date). */
export const MAX_TRIAL_DAYS_AHEAD = 60;
