import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { disconnectDatabase } from '../../src/config/database.js';
import { platformToday } from '../../src/modules/billing/billing.entitlement.js';
import { addDays } from '../../src/utils/dates.js';
import { captureEmails, dataOf, errorOf } from '../setup/auth-helpers.js';
import { databaseReachable, ownerPrisma, resetDatabase } from '../setup/db.js';
import {
  addBranch,
  addStaff,
  createGym,
  createMember,
  createPlan,
  createUser,
  type TestUser,
} from '../setup/gym-helpers.js';

const app = createApp();

interface Summary {
  slug: string;
  gymName: string;
  branchName: string;
  distanceKm: number | null;
  openNow: boolean;
  priceFromPaise: number | null;
}

const ALL_DAY = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
  weekday,
  opens: '00:00',
  closes: '24:00',
}));

describe.skipIf(!databaseReachable)('gym discovery: listings (real PostgreSQL)', () => {
  let owner: TestUser;
  let gymId: string;
  let branchId: string;

  const listingPath = (b = branchId, g = gymId) => `/api/v1/gyms/${g}/branches/${b}/listing`;
  const put = (actor: TestUser, body: Record<string, unknown>, b = branchId, g = gymId) =>
    request(app).put(listingPath(b, g)).set('Authorization', actor.auth).send(body);
  const publish = (actor: TestUser, b = branchId, g = gymId) =>
    request(app)
      .post(`${listingPath(b, g)}/publish`)
      .set('Authorization', actor.auth);
  const search = (query: Record<string, string> = {}) =>
    request(app).get('/api/v1/discover/listings').query(query);
  const slugsOf = (res: request.Response) =>
    (res.body as { data: Summary[] }).data.map((item) => item.slug);
  /** Saves and publishes a listing; returns its slug. */
  const list = async (body: Record<string, unknown>, b = branchId, g = gymId, actor = owner) => {
    const saved = await put(actor, { description: 'Friendly gym', ...body }, b, g);
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const res = await publish(actor, b, g);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return (dataOf(res) as { slug: string }).slug;
  };

  beforeEach(async () => {
    await resetDatabase();
    captureEmails();
    owner = await createUser(app);
    ({ gymId, branchId } = await createGym(app, owner, 'Iron Temple'));
  });
  afterAll(async () => {
    await disconnectDatabase();
  });

  it('is invisible until published, and shows only what was published', async () => {
    expect(
      errorOf(await request(app).get(listingPath()).set('Authorization', owner.auth)).code,
    ).toBe('LISTING_NOT_FOUND');
    // A member and their data exist, and must never appear.
    await createMember(app, owner, gymId, branchId, { fullName: 'Secret Member' });
    const plan = await createPlan(app, owner, gymId, { name: 'Monthly', pricePaise: 150000 });

    const draft = await put(owner, {
      headline: 'Strength and conditioning',
      locality: 'Kothrud',
      amenities: ['PARKING', 'SHOWERS'],
      contactPhone: '+919876543210',
      photoUrls: ['https://cdn.example.com/1.jpg'],
      location: { latitude: 18.5074, longitude: 73.8077 },
      hours: [
        { weekday: 1, opens: '06:00', closes: '12:00' },
        { weekday: 1, opens: '16:00', closes: '22:00' },
      ],
      featuredPlanIds: [plan],
    });
    expect(draft.status, JSON.stringify(draft.body)).toBe(200);
    const listing = dataOf(draft) as { slug: string; isPublished: boolean; hours: unknown[] };
    expect(listing.slug).toMatch(/^iron-temple-main-branch-[a-z0-9]{5}$/);
    expect(listing.isPublished).toBe(false);
    expect(listing.hours).toEqual([
      { weekday: 1, opens: '06:00', closes: '12:00' },
      { weekday: 1, opens: '16:00', closes: '22:00' },
    ]);

    // Draft: not public.
    expect(slugsOf(await search())).toEqual([]);
    expect((await request(app).get(`/api/v1/discover/listings/${listing.slug}`)).status).toBe(404);

    // Publishing needs a description.
    expect((await put(owner, { description: null })).status).toBe(200);
    expect(errorOf(await publish(owner)).code).toBe('LISTING_DESCRIPTION_REQUIRED');
    expect(
      (
        await put(owner, {
          description: 'Open to all',
          featuredPlanIds: [plan],
          location: { latitude: 18.5074, longitude: 73.8077 },
        })
      ).status,
    ).toBe(200);
    expect((await publish(owner)).status).toBe(200);
    // ...and a published listing cannot lose it.
    expect(errorOf(await put(owner, { description: null })).code).toBe(
      'LISTING_DESCRIPTION_REQUIRED',
    );

    const found = await search();
    expect(found.status).toBe(200);
    expect(found.headers['cache-control']).toBe('public, max-age=60');
    expect(found.body).toMatchObject({
      data: [{ slug: listing.slug, gymName: 'Iron Temple', priceFromPaise: 150000 }],
      meta: { total: 1 },
    });

    const page = await request(app).get(`/api/v1/discover/listings/${listing.slug}`);
    expect(page.status).toBe(200);
    expect(page.headers['cache-control']).toBe('public, max-age=60');
    const body = JSON.stringify(page.body);
    expect(body).not.toContain('Secret Member');
    expect(body).not.toContain(gymId);
    expect(body).not.toContain(branchId);
    expect(body).not.toContain(owner.email);
    expect(Object.keys(dataOf(page)).sort()).toEqual(
      [
        'address',
        'amenities',
        'audience',
        'branchName',
        'contact',
        'description',
        'gymName',
        'headline',
        'hours',
        'location',
        'openNow',
        'photoUrls',
        'plans',
        'publishedAt',
        'slug',
        'timezone',
      ].sort(),
    );
    expect(dataOf(page)['plans']).toEqual([
      expect.objectContaining({ id: plan, name: 'Monthly', pricePaise: 150000 }),
    ]);

    // Unpublishing hides it again at once.
    const down = await request(app)
      .post(`${listingPath()}/unpublish`)
      .set('Authorization', owner.auth);
    expect(down.status).toBe(200);
    expect(slugsOf(await search())).toEqual([]);
  });

  it('features only ACTIVE plans of this gym sold at this branch', async () => {
    const other = await addBranch(app, owner, gymId, 'Baner');
    const elsewhere = await createPlan(app, owner, gymId, { branchIds: [other] });
    const archived = await createPlan(app, owner, gymId);
    await request(app)
      .patch(`/api/v1/gyms/${gymId}/plans/${archived}`)
      .set('Authorization', owner.auth)
      .send({ status: 'ARCHIVED' });
    const stranger = await createUser(app);
    const strangerGym = await createGym(app, stranger, 'Other Gym');
    const foreign = await createPlan(app, stranger, strangerGym.gymId);
    const here = await createPlan(app, owner, gymId, { branchIds: [branchId] });

    for (const planId of [elsewhere, archived, foreign]) {
      const res = await put(owner, { featuredPlanIds: [here, planId] });
      expect(res.status).toBe(400);
      expect(errorOf(res)).toMatchObject({ code: 'INVALID_PLAN', details: [{ planId }] });
    }
    expect((await put(owner, { featuredPlanIds: [here] })).status).toBe(200);

    // A featured plan archived later disappears from the public page.
    const slug = await list({ featuredPlanIds: [here] });
    await request(app)
      .patch(`/api/v1/gyms/${gymId}/plans/${here}`)
      .set('Authorization', owner.auth)
      .send({ status: 'ARCHIVED' });
    const page = await request(app).get(`/api/v1/discover/listings/${slug}`);
    expect(page.status).toBe(200);
    expect(dataOf(page)['plans']).toEqual([]);
  });

  it('keeps slugs unique across gyms', async () => {
    await list({ slug: 'iron-temple-pune' });
    const stranger = await createUser(app);
    const other = await createGym(app, stranger, 'Other Gym');
    const res = await put(stranger, { slug: 'iron-temple-pune' }, other.branchId, other.gymId);
    expect(res.status).toBe(409);
    expect(errorOf(res).code).toBe('LISTING_SLUG_TAKEN');
  });

  it('searches by text, city, amenities, audience, price, open now and distance', async () => {
    const kothrud = await list({
      locality: 'Kothrud',
      amenities: ['PARKING', 'SHOWERS'],
      location: { latitude: 18.5074, longitude: 73.8077 },
      hours: ALL_DAY,
      featuredPlanIds: [await createPlan(app, owner, gymId, { pricePaise: 120000 })],
    });
    const baner = await addBranch(app, owner, gymId, 'Baner');
    const banerSlug = await list(
      {
        headline: 'Ladies only',
        audience: 'WOMEN_ONLY',
        amenities: ['PARKING'],
        location: { latitude: 18.559, longitude: 73.7868 },
        featuredPlanIds: [await createPlan(app, owner, gymId, { pricePaise: 300000 })],
      },
      baner,
    );
    const stranger = await createUser(app);
    const mumbaiGym = await createGym(app, stranger, 'Sea Breeze Fitness');
    await ownerPrisma.gymBranch.update({
      where: { id: mumbaiGym.branchId },
      data: { city: 'Mumbai' },
    });
    const mumbai = await list(
      { location: { latitude: 19.076, longitude: 72.8777 } },
      mumbaiGym.branchId,
      mumbaiGym.gymId,
      stranger,
    );

    expect(slugsOf(await search()).sort()).toEqual([kothrud, banerSlug, mumbai].sort());
    expect(slugsOf(await search({ city: 'pune' })).sort()).toEqual([kothrud, banerSlug].sort());
    expect(slugsOf(await search({ q: 'breeze' }))).toEqual([mumbai]);
    expect(slugsOf(await search({ q: 'kothrud' }))).toEqual([kothrud]);
    // Wildcards are literal.
    expect(slugsOf(await search({ q: '%%' }))).toEqual([]);
    expect(slugsOf(await search({ amenities: 'PARKING,SHOWERS' }))).toEqual([kothrud]);
    expect(slugsOf(await search({ audience: 'WOMEN_ONLY' }))).toEqual([banerSlug]);
    expect(slugsOf(await search({ minPricePaise: '200000', maxPricePaise: '400000' }))).toEqual([
      banerSlug,
    ]);
    expect(slugsOf(await search({ openNow: 'true' }))).toEqual([kothrud]);

    // Near Kothrud: nearest first, Mumbai (about 120 km) outside a 20 km radius.
    const near = await search({ lat: '18.5074', lng: '73.8077', radiusKm: '20' });
    const items = (near.body as { data: Summary[] }).data;
    expect(items.map((i) => i.slug)).toEqual([kothrud, banerSlug]);
    expect(items[0]?.distanceKm).toBe(0);
    expect(items[1]?.distanceKm).toBeGreaterThan(5);
    expect(items[1]?.distanceKm).toBeLessThan(8);
    expect(slugsOf(await search({ lat: '18.5074', lng: '73.8077', radiusKm: '3' }))).toEqual([
      kothrud,
    ]);

    // Paging.
    const first = await search({ pageSize: '2' });
    expect(first.body).toMatchObject({ meta: { page: 1, pageSize: 2, total: 3 } });
    expect(slugsOf(first)).toHaveLength(2);
    expect(slugsOf(await search({ pageSize: '2', page: '2' }))).toHaveLength(1);

    const cities = await request(app).get('/api/v1/discover/cities');
    expect(cities.status).toBe(200);
    expect(dataOf(cities)).toEqual([
      { city: 'Pune', state: 'Maharashtra', listings: 2 },
      { city: 'Mumbai', state: 'Maharashtra', listings: 1 },
    ]);
    expect(errorOf(await search({ lat: '18.5' })).code).toBe('VALIDATION_ERROR');

    // In the corner of the 3 km search box but about 3.9 km away: the exact distance decides.
    const corner = await addBranch(app, owner, gymId, 'Corner');
    const cornerSlug = await list({ location: { latitude: 18.5324, longitude: 73.8337 } }, corner);
    const near3 = { lat: '18.5074', lng: '73.8077', radiusKm: '3' };
    expect(slugsOf(await search(near3))).toEqual([kothrud]);
    expect(slugsOf(await search({ ...near3, radiusKm: '4.5' }))).toEqual([kothrud, cornerSlug]);
  });

  it('hides listings of inactive branches and suspended gyms', async () => {
    const slug = await list({});
    await request(app)
      .patch(`/api/v1/gyms/${gymId}/branches/${branchId}`)
      .set('Authorization', owner.auth)
      .send({ isActive: false });
    expect(slugsOf(await search())).toEqual([]);
    expect((await request(app).get(`/api/v1/discover/listings/${slug}`)).status).toBe(404);
    expect(errorOf(await publish(owner)).code).toBe('BRANCH_INACTIVE');

    await request(app)
      .patch(`/api/v1/gyms/${gymId}/branches/${branchId}`)
      .set('Authorization', owner.auth)
      .send({ isActive: true });
    expect(slugsOf(await search())).toEqual([slug]);
    await ownerPrisma.gym.update({ where: { id: gymId }, data: { status: 'SUSPENDED' } });
    expect(slugsOf(await search())).toEqual([]);
    expect((await request(app).get(`/api/v1/discover/listings/${slug}`)).status).toBe(404);
    expect(dataOf(await request(app).get('/api/v1/discover/cities'))).toEqual([]);
  });

  it('only OWNER and MANAGER manage listings, within their branches', async () => {
    const baner = await addBranch(app, owner, gymId, 'Baner');
    const receptionist = await createUser(app);
    await addStaff(app, owner, gymId, receptionist, 'RECEPTIONIST');
    const manager = await createUser(app);
    await addStaff(app, owner, gymId, manager, 'MANAGER', [baner]);
    const outsider = await createUser(app);

    expect(errorOf(await put(receptionist, {})).code).toBe('INSUFFICIENT_ROLE');
    expect(errorOf(await put(outsider, {})).code).toBe('GYM_NOT_FOUND');
    expect(errorOf(await put(manager, {})).code).toBe('BRANCH_NOT_FOUND');
    expect(errorOf(await publish(manager)).code).toBe('BRANCH_NOT_FOUND');
    expect((await put(manager, { description: 'Baner gym' }, baner)).status).toBe(200);
    expect((await publish(manager, baner)).status).toBe(200);
    // A branch id of another gym is just "not found".
    const stranger = await createUser(app);
    const other = await createGym(app, stranger, 'Other Gym');
    expect(errorOf(await put(owner, {}, other.branchId)).code).toBe('BRANCH_NOT_FOUND');
  });

  it('a read-only gym can take its listing down but not publish', async () => {
    await list({});
    await ownerPrisma.platformSubscription.update({
      where: { gymId },
      data: { trialEndOn: new Date(`${addDays(platformToday(), -1)}T00:00:00Z`), graceDays: 0 },
    });
    expect(errorOf(await publish(owner)).code).toBe('SUBSCRIPTION_READ_ONLY');
    expect(errorOf(await put(owner, { description: 'x' })).code).toBe('SUBSCRIPTION_READ_ONLY');
    const down = await request(app)
      .post(`${listingPath()}/unpublish`)
      .set('Authorization', owner.auth);
    expect(down.status).toBe(200);
    expect(down.headers['cache-control']).toBe('no-store');
  });
});
