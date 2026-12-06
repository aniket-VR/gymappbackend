import { describe, expect, it } from 'vitest';
import {
  boundingBox,
  escapeLike,
  findOverlap,
  formatTime,
  generateListingSlug,
  haversineKm,
  isOpenAt,
  localWeekdayMinute,
  parseTime,
} from '../../src/modules/discovery/discovery.rules.js';
import {
  createEnquiryBodySchema,
  saveListingBodySchema,
  searchListingsQuerySchema,
} from '../../src/modules/discovery/discovery.validation.js';

describe('opening hours', () => {
  it('parses HH:MM, allowing 24:00 only as a closing time', () => {
    expect(parseTime('00:00', { closing: false })).toBe(0);
    expect(parseTime('06:30', { closing: false })).toBe(390);
    expect(parseTime('23:59', { closing: true })).toBe(1439);
    expect(parseTime('24:00', { closing: true })).toBe(1440);
    expect(parseTime('24:00', { closing: false })).toBeNull();
    for (const bad of ['6:30', '24:01', '12:60', '1230', '', 'ab:cd']) {
      expect(parseTime(bad, { closing: true }), bad).toBeNull();
    }
    expect(formatTime(390)).toBe('06:30');
    expect(formatTime(1440)).toBe('24:00');
  });

  it('finds overlapping intervals on the same weekday only; touching is fine', () => {
    const morning = { weekday: 1, opensMinute: 360, closesMinute: 720 };
    expect(findOverlap([morning, { weekday: 1, opensMinute: 720, closesMinute: 1320 }])).toBeNull();
    expect(findOverlap([morning, { weekday: 2, opensMinute: 600, closesMinute: 900 }])).toBeNull();
    expect(
      findOverlap([
        morning,
        { weekday: 2, opensMinute: 0, closesMinute: 60 },
        { weekday: 1, opensMinute: 719, closesMinute: 800 },
      ]),
    ).toEqual([0, 2]);
  });

  it("knows whether a branch is open now in the branch's own time zone", () => {
    // Monday 2026-12-07 03:30 UTC = 09:00 in Kolkata (UTC+5:30).
    const now = new Date('2026-12-07T03:30:00Z');
    expect(localWeekdayMinute('Asia/Kolkata', now)).toEqual({ weekday: 1, minute: 540 });
    const hours = [{ weekday: 1, opensMinute: 540, closesMinute: 600 }];
    expect(isOpenAt(hours, 'Asia/Kolkata', now)).toBe(true);
    // Closing time is exclusive.
    expect(isOpenAt(hours, 'Asia/Kolkata', new Date('2026-12-07T04:30:00Z'))).toBe(false);
    // Same instant is Sunday evening in New York.
    expect(localWeekdayMinute('America/New_York', now)).toEqual({
      weekday: 7,
      minute: 22 * 60 + 30,
    });
    expect(isOpenAt(hours, 'America/New_York', now)).toBe(false);
    expect(isOpenAt([], 'Asia/Kolkata', now)).toBe(false);
  });
});

describe('distances', () => {
  it('computes great-circle distances', () => {
    // Pune to Mumbai, about 120 km.
    const km = haversineKm(18.5204, 73.8567, 19.076, 72.8777);
    expect(km).toBeGreaterThan(115);
    expect(km).toBeLessThan(125);
    expect(haversineKm(10, 10, 10, 10)).toBe(0);
  });

  it('bounds every point within the radius', () => {
    const box = boundingBox(18.5204, 73.8567, 10);
    // Points exactly 10 km north, south, east, west lie inside the box.
    for (const [lat, lng] of [
      [18.5204 + 10 / 111.2, 73.8567],
      [18.5204 - 10 / 111.2, 73.8567],
      [18.5204, 73.8567 + 10 / (111.2 * Math.cos((18.5204 * Math.PI) / 180))],
      [18.5204, 73.8567 - 10 / (111.2 * Math.cos((18.5204 * Math.PI) / 180))],
    ] as const) {
      expect(haversineKm(18.5204, 73.8567, lat, lng)).toBeLessThanOrEqual(10.01);
      expect(lat).toBeGreaterThanOrEqual(box.minLat);
      expect(lat).toBeLessThanOrEqual(box.maxLat);
      expect(lng).toBeGreaterThanOrEqual(box.minLng);
      expect(lng).toBeLessThanOrEqual(box.maxLng);
    }
    expect(box.maxLat - box.minLat).toBeLessThan(0.2);
    // Near a pole, or across the antimeridian, longitude is not bounded.
    expect(boundingBox(89.99, 0, 10)).toMatchObject({ minLng: -180, maxLng: 180 });
    expect(boundingBox(0, 179.99, 10)).toMatchObject({ minLng: -180, maxLng: 180 });
  });
});

describe('slugs and search text', () => {
  it('generates URL-safe, unique-looking slugs', () => {
    const slug = generateListingSlug('Iron Temple!', 'Kothrud (East)');
    expect(slug).toMatch(/^iron-temple-kothrud-east-[a-z0-9]{5}$/);
    expect(generateListingSlug('Iron Temple', 'Kothrud')).not.toBe(
      generateListingSlug('Iron Temple', 'Kothrud'),
    );
    expect(generateListingSlug('ॐ', '!')).toMatch(/^gym-[a-z0-9]{5}$/);
  });

  it('escapes LIKE wildcards', () => {
    expect(escapeLike('100%_fit\\')).toBe('100\\%\\_fit\\\\');
  });
});

describe('listing validation', () => {
  const valid = { description: 'A gym', hours: [{ weekday: 1, opens: '06:00', closes: '24:00' }] };

  it('turns hours into minutes and rejects bad or overlapping intervals', () => {
    expect(saveListingBodySchema.parse(valid).hours).toEqual([
      { weekday: 1, opensMinute: 360, closesMinute: 1440 },
    ]);
    for (const hours of [
      [{ weekday: 1, opens: '10:00', closes: '09:00' }],
      [{ weekday: 1, opens: '10:00', closes: '10:00' }],
      [{ weekday: 8, opens: '10:00', closes: '11:00' }],
      [{ weekday: 1, opens: '24:00', closes: '24:00' }],
      [
        { weekday: 1, opens: '06:00', closes: '12:00' },
        { weekday: 1, opens: '11:00', closes: '13:00' },
      ],
    ]) {
      expect(saveListingBodySchema.safeParse({ hours }).success, JSON.stringify(hours)).toBe(false);
    }
  });

  it('accepts only https links without credentials, and at most 10 distinct photos', () => {
    const ok = (body: Record<string, unknown>) => saveListingBodySchema.safeParse(body).success;
    expect(
      ok({ websiteUrl: 'https://example.com', photoUrls: ['https://cdn.example.com/a.jpg'] }),
    ).toBe(true);
    expect(ok({ websiteUrl: 'http://example.com' })).toBe(false);
    expect(ok({ websiteUrl: 'javascript:alert(1)' })).toBe(false);
    expect(ok({ photoUrls: ['data:image/png;base64,AAAA'] })).toBe(false);
    expect(ok({ websiteUrl: 'https://user:pass@example.com' })).toBe(false);
    expect(ok({ photoUrls: Array.from({ length: 11 }, (_, i) => `https://x.com/${i}.jpg`) })).toBe(
      false,
    );
    expect(ok({ photoUrls: ['https://x.com/a.jpg', 'https://x.com/a.jpg'] })).toBe(false);
    expect(ok({ amenities: ['PARKING', 'PARKING'] })).toBe(false);
    expect(ok({ amenities: ['HELIPAD'] })).toBe(false);
    expect(ok({ slug: 'Bad Slug' })).toBe(false);
    expect(ok({ gymId: '0190a0a0-0000-7000-8000-000000000000' })).toBe(false);
  });

  it('parses search filters', () => {
    expect(
      searchListingsQuerySchema.parse({ amenities: 'PARKING, SHOWERS', openNow: 'true' }),
    ).toMatchObject({ amenities: ['PARKING', 'SHOWERS'], openNow: true, radiusKm: 10 });
    const bad = (query: Record<string, string>) =>
      searchListingsQuerySchema.safeParse(query).success === false;
    expect(bad({ lat: '18.5' })).toBe(true);
    expect(bad({ lat: '18.5', lng: '73.8', radiusKm: '51' })).toBe(true);
    expect(bad({ minPricePaise: '500', maxPricePaise: '100' })).toBe(true);
    expect(bad({ amenities: 'HELIPAD' })).toBe(true);
    expect(bad({ q: 'x' })).toBe(true);
    expect(bad({ pageSize: '51' })).toBe(true);
  });

  it('requires a preferred date for a trial visit', () => {
    const base = { fullName: 'Asha Patil', phone: '+919876543210' };
    expect(createEnquiryBodySchema.safeParse(base).success).toBe(true);
    expect(createEnquiryBodySchema.safeParse({ ...base, kind: 'TRIAL_VISIT' }).success).toBe(false);
    expect(
      createEnquiryBodySchema.safeParse({
        ...base,
        kind: 'TRIAL_VISIT',
        preferredDate: '2026-12-08',
      }).success,
    ).toBe(true);
    expect(createEnquiryBodySchema.safeParse({ ...base, fullName: 'A' }).success).toBe(false);
  });
});
