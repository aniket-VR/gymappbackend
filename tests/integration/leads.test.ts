import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { disconnectDatabase, prisma } from '../../src/config/database.js';
import { platformToday } from '../../src/modules/billing/billing.entitlement.js';
import { addDays, todayIn } from '../../src/utils/dates.js';
import { captureEmails, dataOf, errorOf } from '../setup/auth-helpers.js';
import { databaseReachable, ownerPrisma, resetDatabase } from '../setup/db.js';
import {
  addBranch,
  addStaff,
  createGym,
  createMember,
  createUser,
  type TestUser,
} from '../setup/gym-helpers.js';

const app = createApp();

interface Lead {
  id: string;
  status: string;
  branchId: string;
  kind: string;
  email: string | null;
  statusNote: string | null;
  member: { id: string; memberNumber: number } | null;
  contactedAt: string | null;
  closedAt: string | null;
}

describe.skipIf(!databaseReachable)('leads: enquiries and the desk inbox (real PostgreSQL)', () => {
  let owner: TestUser;
  let person: TestUser;
  let gymId: string;
  let branchId: string;
  let slug: string;

  const enquire = (actor: TestUser | null, body: Record<string, unknown> = {}, s = slug) => {
    const req = request(app).post(`/api/v1/discover/listings/${s}/enquiries`);
    if (actor) req.set('Authorization', actor.auth);
    return req.send({ fullName: 'Asha Patil', phone: '+919876500001', ...body });
  };
  const g = (path: string) => `/api/v1/gyms/${gymId}${path}`;
  const get = (actor: TestUser, path: string) =>
    request(app).get(path).set('Authorization', actor.auth);
  const patch = (actor: TestUser, leadId: string, body: Record<string, unknown>) =>
    request(app)
      .patch(g(`/leads/${leadId}`))
      .set('Authorization', actor.auth)
      .send(body);
  const convert = (actor: TestUser, leadId: string, body: Record<string, unknown> = {}) =>
    request(app)
      .post(g(`/leads/${leadId}/convert`))
      .set('Authorization', actor.auth)
      .send(body);
  const publishListing = async (actor: TestUser, g2: string, b: string) => {
    const path = `/api/v1/gyms/${g2}/branches/${b}/listing`;
    const put = await request(app)
      .put(path)
      .set('Authorization', actor.auth)
      .send({ description: 'Friendly gym' });
    expect(put.status, JSON.stringify(put.body)).toBe(200);
    const res = await request(app).post(`${path}/publish`).set('Authorization', actor.auth);
    expect(res.status).toBe(200);
    return (dataOf(res) as { slug: string }).slug;
  };
  const newLead = async (actor: TestUser = person, body: Record<string, unknown> = {}) => {
    const res = await enquire(actor, body);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return (dataOf(res) as { id: string }).id;
  };
  const totalOf = (res: request.Response) => (res.body as { meta: { total: number } }).meta.total;
  const lead = async (leadId: string, actor = owner) => {
    const res = await get(actor, g(`/leads/${leadId}`));
    expect(res.status).toBe(200);
    return dataOf(res) as unknown as Lead;
  };

  beforeEach(async () => {
    await resetDatabase();
    captureEmails();
    owner = await createUser(app);
    person = await createUser(app);
    ({ gymId, branchId } = await createGym(app, owner, 'Iron Temple'));
    slug = await publishListing(owner, gymId, branchId);
  });
  afterAll(async () => {
    await disconnectDatabase();
  });

  it('takes enquiries from signed-in, verified users only, for published listings', async () => {
    expect((await enquire(null)).status).toBe(401);
    await prisma.user.update({ where: { id: person.id }, data: { emailVerifiedAt: null } });
    expect(errorOf(await enquire(person)).code).toBe('EMAIL_NOT_VERIFIED');
    await prisma.user.update({ where: { id: person.id }, data: { emailVerifiedAt: new Date() } });
    expect(errorOf(await enquire(person, {}, 'no-such-gym')).code).toBe('LISTING_NOT_FOUND');
    // The client cannot pick the gym or branch.
    const sneaky = await enquire(person, { gymId, branchId });
    expect(errorOf(sneaky).code).toBe('VALIDATION_ERROR');

    const res = await enquire(person, { message: 'Do you have a squat rack?' });
    expect(res.status).toBe(201);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(dataOf(res)).toMatchObject({
      gymName: 'Iron Temple',
      branchName: 'Main Branch',
      kind: 'ENQUIRY',
      status: 'NEW',
      // Defaults to the account's email.
      email: person.email,
    });
    const stored = await ownerPrisma.lead.findFirstOrThrow({ where: { userId: person.id } });
    expect(stored).toMatchObject({ gymId, branchId, status: 'NEW' });

    // One open enquiry per branch.
    expect(errorOf(await enquire(person)).code).toBe('ENQUIRY_ALREADY_OPEN');
    // Unpublished: no longer accepts enquiries.
    await request(app)
      .post(`/api/v1/gyms/${gymId}/branches/${branchId}/listing/unpublish`)
      .set('Authorization', owner.auth);
    expect(errorOf(await enquire(await createUser(app))).code).toBe('LISTING_NOT_FOUND');
  });

  it('checks trial visit dates in the branch time zone', async () => {
    const today = todayIn('Asia/Kolkata');
    const trial = (preferredDate: string) =>
      enquire(person, { kind: 'TRIAL_VISIT', preferredDate });
    expect(errorOf(await trial(addDays(today, -1))).code).toBe('VALIDATION_ERROR');
    expect(errorOf(await trial(addDays(today, 61))).code).toBe('VALIDATION_ERROR');
    const res = await trial(addDays(today, 60));
    expect(res.status).toBe(201);
    expect(dataOf(res)).toMatchObject({ kind: 'TRIAL_VISIT', preferredDate: addDays(today, 60) });
  });

  it("notifies the branch's owners and managers, not other staff", async () => {
    const baner = await addBranch(app, owner, gymId, 'Baner');
    const manager = await createUser(app);
    await addStaff(app, owner, gymId, manager, 'MANAGER', [branchId]);
    const banerManager = await createUser(app);
    await addStaff(app, owner, gymId, banerManager, 'MANAGER', [baner]);
    const receptionist = await createUser(app);
    await addStaff(app, owner, gymId, receptionist, 'RECEPTIONIST');

    const leadId = await newLead(person, {
      kind: 'TRIAL_VISIT',
      preferredDate: addDays(todayIn('Asia/Kolkata'), 2),
    });
    const notes = await ownerPrisma.notification.findMany({ where: { type: 'LEAD_RECEIVED' } });
    expect(notes.map((n) => n.userId).sort()).toEqual([owner.id, manager.id].sort());
    expect(notes[0]?.title).toBe('New enquiry for Main Branch');
    expect(notes[0]?.body).toContain('Asha Patil asked for a free trial visit');
    // Contact details stay in the lead, not in emails or pushes.
    expect(notes[0]?.body).not.toContain('+919876500001');
    expect(notes[0]?.data).toEqual({ gymId, leadId });
  });

  it('refuses enquiries while the gym is read-only', async () => {
    await ownerPrisma.platformSubscription.update({
      where: { gymId },
      data: { trialEndOn: new Date(`${addDays(platformToday(), -1)}T00:00:00Z`), graceDays: 0 },
    });
    const res = await enquire(person);
    expect(res.status).toBe(409);
    expect(errorOf(res).code).toBe('ENQUIRIES_PAUSED');
    expect(await ownerPrisma.lead.count()).toBe(0);
  });

  it('limits enquiries per account', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 11; i += 1) statuses.push((await enquire(person)).status);
    expect(statuses[0]).toBe(201);
    expect(statuses.slice(1, 10).every((s) => s === 409)).toBe(true);
    expect(statuses[10]).toBe(429);
    // Someone else is not affected.
    expect((await enquire(await createUser(app))).status).toBe(201);
  });

  it('the desk works leads: contacted, closed, reopened; a converted lead is final', async () => {
    const receptionist = await createUser(app);
    await addStaff(app, owner, gymId, receptionist, 'RECEPTIONIST');
    const trainer = await createUser(app);
    await addStaff(app, owner, gymId, trainer, 'TRAINER');
    const leadId = await newLead();

    expect(errorOf(await get(trainer, g('/leads'))).code).toBe('INSUFFICIENT_ROLE');
    const list = await get(receptionist, g('/leads?status=NEW'));
    expect(list.status).toBe(200);
    expect(list.headers['cache-control']).toBe('no-store');
    expect(list.body).toMatchObject({
      data: [{ id: leadId, fromAppUser: true }],
      meta: { total: 1 },
    });
    expect(totalOf(await get(receptionist, g('/leads?search=asha')))).toBe(1);
    expect(totalOf(await get(receptionist, g('/leads?search=nobody')))).toBe(0);

    const contacted = await patch(receptionist, leadId, { status: 'CONTACTED', note: 'Called' });
    expect(contacted.status).toBe(200);
    expect(dataOf(contacted)).toMatchObject({
      status: 'CONTACTED',
      statusNote: 'Called',
      handledBy: { userId: receptionist.id },
    });
    const firstContact = (dataOf(contacted) as unknown as Lead).contactedAt;
    expect(firstContact).not.toBeNull();

    expect(dataOf(await patch(receptionist, leadId, { status: 'CLOSED' }))).toMatchObject({
      status: 'CLOSED',
    });
    expect((await lead(leadId)).closedAt).not.toBeNull();
    // Reopen: contacted again, the first contact time kept.
    const reopened = dataOf(await patch(owner, leadId, { status: 'CONTACTED' })) as unknown as Lead;
    expect(reopened).toMatchObject({
      status: 'CONTACTED',
      closedAt: null,
      contactedAt: firstContact,
    });

    const member = await convert(receptionist, leadId);
    expect(member.status, JSON.stringify(member.body)).toBe(200);
    expect(dataOf(member)).toMatchObject({ status: 'CONVERTED' });
    expect(errorOf(await patch(owner, leadId, { status: 'CLOSED' })).code).toBe('LEAD_NOT_OPEN');
    expect(errorOf(await convert(owner, leadId)).code).toBe('LEAD_NOT_OPEN');
    // A note can still be added.
    expect((await patch(owner, leadId, { note: 'Joined on the spot' })).status).toBe(200);
    expect(errorOf(await patch(owner, leadId, { status: 'CONVERTED' })).code).toBe(
      'VALIDATION_ERROR',
    );
  });

  it("converts into a new member linked to the enquirer's account, or an existing member", async () => {
    const leadId = await newLead(person, { email: 'asha@example.com' });
    const res = await convert(owner, leadId);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const converted = dataOf(res) as unknown as Lead;
    const member = await ownerPrisma.member.findUniqueOrThrow({
      where: { id: converted.member?.id ?? '' },
    });
    expect(member).toMatchObject({
      gymId,
      homeBranchId: branchId,
      fullName: 'Asha Patil',
      phone: '+919876500001',
      email: 'asha@example.com',
      userId: person.id,
    });
    // The member app now shows the gym to the person.
    const mine = await get(person, '/api/v1/users/me/memberships');
    expect(mine.status).toBe(200);

    // Existing member: marked, never linked to the enquirer.
    const other = await createUser(app);
    const existing = await createMember(app, owner, gymId, branchId);
    const second = await newLead(other);
    const marked = await convert(owner, second, { memberId: existing });
    expect(marked.status).toBe(200);
    expect((dataOf(marked) as unknown as Lead).member?.id).toBe(existing);
    expect(
      (await ownerPrisma.member.findUniqueOrThrow({ where: { id: existing } })).userId,
    ).toBeNull();

    // Another gym's member is not found.
    const stranger = await createUser(app);
    const otherGym = await createGym(app, stranger, 'Other Gym');
    const foreign = await createMember(app, stranger, otherGym.gymId, otherGym.branchId);
    const third = await newLead(await createUser(app));
    expect(errorOf(await convert(owner, third, { memberId: foreign })).code).toBe(
      'MEMBER_NOT_FOUND',
    );
    expect(errorOf(await convert(owner, third, { homeBranchId: otherGym.branchId })).code).toBe(
      'INVALID_BRANCH',
    );
  });

  it('branch-restricted staff see and work only their branches’ leads', async () => {
    const baner = await addBranch(app, owner, gymId, 'Baner');
    const banerSlug = await publishListing(owner, gymId, baner);
    const banerDesk = await createUser(app);
    await addStaff(app, owner, gymId, banerDesk, 'RECEPTIONIST', [baner]);

    const mainLead = await newLead();
    const banerRes = await enquire(person, {}, banerSlug);
    expect(banerRes.status).toBe(201);
    const banerLead = (dataOf(banerRes) as { id: string }).id;

    const list = await get(banerDesk, g('/leads'));
    expect((list.body as { data: Lead[] }).data.map((l) => l.id)).toEqual([banerLead]);
    expect(errorOf(await get(banerDesk, g(`/leads/${mainLead}`))).code).toBe('LEAD_NOT_FOUND');
    expect(errorOf(await patch(banerDesk, mainLead, { status: 'CLOSED' })).code).toBe(
      'LEAD_NOT_FOUND',
    );
    expect(errorOf(await convert(banerDesk, banerLead, { homeBranchId: branchId })).code).toBe(
      'BRANCH_RESTRICTED',
    );

    // Another gym's staff cannot reach these leads at all.
    const stranger = await createUser(app);
    const otherGym = await createGym(app, stranger, 'Other Gym');
    const foreign = await request(app)
      .get(`/api/v1/gyms/${otherGym.gymId}/leads/${mainLead}`)
      .set('Authorization', stranger.auth);
    expect(errorOf(foreign).code).toBe('LEAD_NOT_FOUND');
  });

  it('people see and withdraw only their own enquiries, without staff notes', async () => {
    const leadId = await newLead();
    await patch(owner, leadId, { status: 'CONTACTED', note: 'Seems unsure about price' });
    const other = await createUser(app);

    const mine = await get(person, '/api/v1/users/me/enquiries');
    expect(mine.status).toBe(200);
    expect(mine.headers['cache-control']).toBe('no-store');
    expect(mine.body).toMatchObject({
      data: [
        { id: leadId, status: 'CONTACTED', gymName: 'Iron Temple', branchName: 'Main Branch' },
      ],
      meta: { total: 1 },
    });
    const text = JSON.stringify(mine.body);
    expect(text).not.toContain('unsure');
    expect(text).not.toContain(owner.id);
    expect(totalOf(await get(other, '/api/v1/users/me/enquiries'))).toBe(0);

    const withdraw = (actor: TestUser) =>
      request(app)
        .post(`/api/v1/users/me/enquiries/${leadId}/withdraw`)
        .set('Authorization', actor.auth);
    expect(errorOf(await withdraw(other)).code).toBe('LEAD_NOT_FOUND');
    // Gym staff are not the enquirer either.
    expect(errorOf(await withdraw(owner)).code).toBe('LEAD_NOT_FOUND');
    const done = await withdraw(person);
    expect(done.status).toBe(200);
    expect(dataOf(done)).toMatchObject({ status: 'CLOSED' });
    expect(errorOf(await withdraw(person)).code).toBe('LEAD_NOT_OPEN');
    // Withdrawn: a new enquiry is allowed.
    expect((await enquire(person)).status).toBe(201);
  });
});
