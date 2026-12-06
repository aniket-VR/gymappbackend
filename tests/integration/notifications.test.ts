import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { disconnectDatabase } from '../../src/config/database.js';
import { mailer } from '../../src/integrations/mailer.js';
import { push } from '../../src/integrations/push.js';
import {
  deliverDue,
  deliverOne,
  findDueDeliveries,
} from '../../src/modules/notifications/notifications.delivery.js';
import { runGymReminders } from '../../src/modules/notifications/notifications.reminders.js';
import { addDays, fromCalendarDate, todayIn } from '../../src/utils/dates.js';
import { captureEmails, dataOf, errorOf } from '../setup/auth-helpers.js';
import { databaseReachable, ownerPrisma, resetDatabase } from '../setup/db.js';
import {
  addBranch,
  addStaff,
  addTrainer,
  createGym,
  createMember,
  createPlan,
  createUser,
  type TestUser,
} from '../setup/gym-helpers.js';

const app = createApp();
const today = () => todayIn('Asia/Kolkata');
/** 10:30 in India today: inside the default 9:00 reminder window. */
const morning = () => new Date(`${today()}T05:00:00.000Z`);
/** 07:30 in India today: before the reminder hour. */
const early = () => new Date(`${today()}T02:00:00.000Z`);
/** Sign-up emails, also captured. */
const VERIFY = 'Verify your GymConnect email address';
const TOKEN = 'fcm-token-aaaaaaaaaaaaaaaaaaaaaaaa:APA91b';

interface Inbox {
  data: {
    id: string;
    type: string;
    gymName: string;
    title: string;
    body: string;
    readAt: string | null;
    data: Record<string, string>;
  }[];
  meta: { total: number; unreadCount: number };
}

describe.skipIf(!databaseReachable)('notifications (real PostgreSQL)', () => {
  let owner: TestUser;
  let reception: TestUser;
  let person: TestUser; // the member's app account
  let gymId: string;
  let mainBranch: string;
  let memberId: string;
  let planId: string;
  let emails: { to: string; subject: string; text: string }[];

  const g = (path: string) => `/api/v1/gyms/${gymId}${path}`;
  const as = (actor: TestUser) => ({
    get: (path: string) => request(app).get(path).set('Authorization', actor.auth),
    post: (path: string, body: Record<string, unknown> = {}) =>
      request(app).post(path).set('Authorization', actor.auth).send(body),
    patch: (path: string, body: Record<string, unknown>) =>
      request(app).patch(path).set('Authorization', actor.auth).send(body),
  });
  const inbox = async (user: TestUser, query = '') => {
    const res = await as(user).get(`/api/v1/users/me/notifications${query}`);
    expect(res.status).toBe(200);
    return res.body as Inbox;
  };
  const linkedMember = async (user: TestUser, branch = mainBranch) => {
    const id = await createMember(app, owner, gymId, branch, { email: user.email });
    expect((await as(owner).post(g(`/members/${id}/account-link`))).status).toBe(200);
    return id;
  };
  const sell = async (member: string, extra: Record<string, unknown> = {}) => {
    const res = await as(owner).post(g(`/members/${member}/subscriptions`), { planId, ...extra });
    expect(res.status).toBe(201);
    return (dataOf(res) as { id: string }).id;
  };
  const pay = (subscriptionId: string, amountPaise: number) =>
    as(reception).post(g('/payments'), { subscriptionId, amountPaise, method: 'UPI' });
  const notificationsOf = (where: Record<string, unknown> = {}) =>
    ownerPrisma.notification.findMany({
      where: { gymId, ...where },
      include: { deliveries: { orderBy: { channel: 'asc' } } },
      orderBy: { createdAt: 'asc' },
    });
  /** Moves a subscription's dates (test setup only: the owner role bypasses the API). */
  const setDates = (id: string, start: string, end: string) =>
    ownerPrisma.memberSubscription.update({
      where: { id },
      data: {
        startDate: fromCalendarDate(start),
        baseEndDate: fromCalendarDate(end),
        endDate: fromCalendarDate(end),
      },
    });
  const remind = (now = morning()) => runGymReminders({ id: gymId, name: 'Iron Temple' }, now);
  const settings = (body: Record<string, unknown>) =>
    as(owner).patch(g('/notification-settings'), body);

  beforeEach(async () => {
    await resetDatabase();
    emails = captureEmails();
    owner = await createUser(app);
    ({ gymId, branchId: mainBranch } = await createGym(app, owner));
    reception = await createUser(app);
    await addStaff(app, owner, gymId, reception, 'RECEPTIONIST');
    person = await createUser(app);
    memberId = await linkedMember(person);
    planId = await createPlan(app, owner, gymId);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await disconnectDatabase();
  });

  describe('receipts and delivery', () => {
    it('sends the linked member a receipt: inbox now, email and push from the worker', async () => {
      const sub = await sell(memberId);
      const paid = await pay(sub, 40000);
      expect(paid.status).toBe(201);
      const receiptNo = (dataOf(paid) as { receiptNo: string }).receiptNo;

      const box = await inbox(person);
      expect(box.meta).toMatchObject({ total: 1, unreadCount: 1 });
      expect(box.data[0]).toMatchObject({
        type: 'PAYMENT_RECEIPT',
        gymName: 'Iron Temple',
        title: 'Payment received by Iron Temple',
        readAt: null,
        data: { gymId, paymentId: (dataOf(paid) as { id: string }).id },
      });
      expect(box.data[0]?.body).toContain(receiptNo);
      expect(box.data[0]?.body).toContain('Still due: ₹600.00');

      const [n] = await notificationsOf();
      expect(n?.deliveries.map((d) => [d.channel, d.status])).toEqual([
        ['EMAIL', 'PENDING'],
        ['PUSH', 'PENDING'],
      ]);

      await as(person).post('/api/v1/users/me/notifications/push-devices', {
        token: TOKEN,
        platform: 'ANDROID',
      });
      const stranger = await createUser(app);
      await as(stranger).post('/api/v1/users/me/notifications/push-devices', {
        token: `${TOKEN}-stranger`,
        platform: 'IOS',
      });
      const pushed = vi.spyOn(push, 'send').mockResolvedValue('SENT');
      expect((await deliverDue()).sort()).toEqual(['SENT', 'SENT']);
      expect(emails.filter((e) => e.to === person.email && e.subject !== VERIFY)).toEqual([
        expect.objectContaining({ subject: 'Payment received by Iron Temple' }),
      ]);
      expect(pushed).toHaveBeenCalledOnce();
      expect(pushed.mock.calls[0]?.[0]).toMatchObject({
        token: TOKEN,
        title: 'Payment received by Iron Temple',
        data: { type: 'PAYMENT_RECEIPT', notificationId: n?.id },
      });
      const [after] = await notificationsOf();
      expect(after?.deliveries.every((d) => d.status === 'SENT' && d.sentAt)).toBe(true);
      // Nothing left to send, and a sent delivery is never sent again, even when asked directly.
      expect(await deliverDue()).toEqual([]);
      for (const d of after?.deliveries ?? []) {
        expect(await deliverOne(gymId, d.id, new Date(Date.now() + 86_400_000))).toBe('NOT_DUE');
      }
      expect(pushed).toHaveBeenCalledOnce();
    });

    it('sends nothing to suspended accounts', async () => {
      await ownerPrisma.user.update({ where: { id: person.id }, data: { status: 'SUSPENDED' } });
      await pay(await sell(memberId), 1000);
      expect(await notificationsOf()).toEqual([]);
    });

    it('sends nothing for members without an app account, and refunds say so', async () => {
      const walkIn = await createMember(app, owner, gymId, mainBranch);
      await pay(await sell(walkIn), 1000);
      expect(await notificationsOf()).toEqual([]);

      const sub = await sell(memberId);
      await pay(sub, 5000);
      const refunded = await as(owner).post(g('/payments/refunds'), {
        subscriptionId: sub,
        amountPaise: 2000,
        method: 'CASH',
        reason: 'Overcharged',
      });
      expect(refunded.status).toBe(201);
      expect((await inbox(person)).data.map((n) => n.type)).toEqual([
        'REFUND_RECEIPT',
        'PAYMENT_RECEIPT',
      ]);
    });

    it('retries failures with backoff, then gives up; never sends one twice', async () => {
      await pay(await sell(memberId), 1000);
      vi.spyOn(mailer, 'send').mockRejectedValue(new Error('421 try again later'));
      let now = new Date();
      const email = (await notificationsOf())[0]?.deliveries.find((d) => d.channel === 'EMAIL');
      expect(await deliverOne(gymId, email?.id ?? '', now)).toBe('RETRY');
      let row = await ownerPrisma.notificationDelivery.findUniqueOrThrow({
        where: { id: email?.id },
      });
      expect(row).toMatchObject({
        status: 'PENDING',
        attempts: 1,
        lastError: '421 try again later',
      });
      expect(row.nextAttemptAt.getTime()).toBe(now.getTime() + 60_000);
      // Not due again until the backoff has passed.
      expect(await deliverOne(gymId, row.id, now)).toBe('NOT_DUE');
      for (let attempt = 2; attempt <= 5; attempt += 1) {
        now = new Date(now.getTime() + 3 * 60 * 60 * 1000);
        expect(await deliverOne(gymId, row.id, now)).toBe(attempt < 5 ? 'RETRY' : 'FAILED');
      }
      row = await ownerPrisma.notificationDelivery.findUniqueOrThrow({ where: { id: row.id } });
      expect(row).toMatchObject({ status: 'FAILED', attempts: 5, sentAt: null });

      // Two workers racing for the same delivery: one sends, the other finds it taken.
      vi.restoreAllMocks();
      emails = captureEmails();
      await pay(await sell(await linkedMember(await createUser(app))), 1000);
      const fresh = (
        await notificationsOf({ deliveries: { some: { status: 'PENDING', attempts: 0 } } })
      )
        .flatMap((n) => n.deliveries)
        .find((d) => d.channel === 'EMAIL' && d.attempts === 0);
      const outcomes = await Promise.all([
        deliverOne(gymId, fresh?.id ?? ''),
        deliverOne(gymId, fresh?.id ?? ''),
      ]);
      expect(outcomes.sort()).toEqual(['NOT_DUE', 'SENT']);
      expect(emails.filter((e) => e.subject !== VERIFY)).toHaveLength(1);
    });

    it('skips push without devices, forgets dead tokens, skips unverified emails', async () => {
      await pay(await sell(memberId), 1000);
      const [n] = await notificationsOf();
      const pushId = n?.deliveries.find((d) => d.channel === 'PUSH')?.id ?? '';
      expect(await deliverOne(gymId, pushId)).toBe('SKIPPED');
      expect(
        await ownerPrisma.notificationDelivery.findUniqueOrThrow({ where: { id: pushId } }),
      ).toMatchObject({ status: 'SKIPPED', lastError: 'no devices' });

      await as(person).post('/api/v1/users/me/notifications/push-devices', {
        token: TOKEN,
        platform: 'IOS',
      });
      vi.spyOn(push, 'send').mockResolvedValue('INVALID_TOKEN');
      await pay(await sell(memberId, { startDate: addDays(today(), 40) }), 1000);
      expect(await deliverDue()).toContain('SKIPPED');
      expect(await ownerPrisma.pushDevice.count()).toBe(0);

      await ownerPrisma.user.update({ where: { id: person.id }, data: { emailVerifiedAt: null } });
      await pay(await sell(memberId, { startDate: addDays(today(), 80) }), 1000);
      const sent = emails.length;
      await deliverDue();
      expect(emails).toHaveLength(sent);
      const last = (await notificationsOf()).at(-1);
      expect(last?.deliveries.find((d) => d.channel === 'EMAIL')).toMatchObject({
        status: 'SKIPPED',
        lastError: 'email not verified',
      });
    });

    it("the worker's sweep finds due deliveries across gyms", async () => {
      await pay(await sell(memberId), 1000);
      const other = await createUser(app);
      const otherGym = await createGym(app, other, 'Other Gym');
      const otherMember = await createMember(app, other, otherGym.gymId, otherGym.branchId, {
        email: person.email,
      });
      await request(app)
        .post(`/api/v1/gyms/${otherGym.gymId}/members/${otherMember}/account-link`)
        .set('Authorization', other.auth);
      const otherPlan = await createPlan(app, other, otherGym.gymId);
      const otherSub = await request(app)
        .post(`/api/v1/gyms/${otherGym.gymId}/members/${otherMember}/subscriptions`)
        .set('Authorization', other.auth)
        .send({ planId: otherPlan });
      await request(app)
        .post(`/api/v1/gyms/${otherGym.gymId}/payments`)
        .set('Authorization', other.auth)
        .send({
          subscriptionId: (dataOf(otherSub) as { id: string }).id,
          amountPaise: 1,
          method: 'CASH',
        });

      const due = await findDueDeliveries(100);
      expect(new Set(due.map((d) => d.gymId))).toEqual(new Set([gymId, otherGym.gymId]));
      expect(due).toHaveLength(4);
      // One inbox, both gyms.
      expect(new Set((await inbox(person)).data.map((n) => n.gymName))).toEqual(
        new Set(['Iron Temple', 'Other Gym']),
      );
    });
  });

  describe('preferences', () => {
    it('drops opted-out channels from reminders, never from receipts', async () => {
      const prefs = await as(person).patch('/api/v1/users/me/notifications/preferences', {
        notifyEmail: false,
        notifyPush: false,
      });
      expect(dataOf(prefs)).toEqual({ notifyEmail: false, notifyPush: false });
      const sub = await sell(memberId);
      await pay(sub, 1000);
      await setDates(sub, addDays(today(), -20), addDays(today(), 7));
      await remind();
      const [receipt, reminder] = await notificationsOf();
      expect(receipt?.deliveries.map((d) => d.channel)).toEqual(['EMAIL', 'PUSH']);
      expect(reminder).toMatchObject({ type: 'MEMBERSHIP_EXPIRING', deliveries: [] });
      expect((await as(person).get('/api/v1/users/me/notifications/preferences')).body).toEqual({
        data: { notifyEmail: false, notifyPush: false },
      });
      expect(
        (await as(person).patch('/api/v1/users/me/notifications/preferences', {})).status,
      ).toBe(400);
    });

    it('moves a token to the last user, keeps 10 installs, unregisters only your own', async () => {
      const devices = '/api/v1/users/me/notifications/push-devices';
      expect((await as(person).post(devices, { token: 'short', platform: 'ANDROID' })).status).toBe(
        400,
      );
      expect((await as(person).post(devices, { token: TOKEN, platform: 'ANDROID' })).status).toBe(
        204,
      );
      const other = await createUser(app);
      await as(other).post(devices, { token: TOKEN, platform: 'ANDROID' });
      expect(await ownerPrisma.pushDevice.findMany({ select: { userId: true } })).toEqual([
        { userId: other.id },
      ]);
      // Someone else cannot unregister it.
      expect((await as(person).post(`${devices}/unregister`, { token: TOKEN })).status).toBe(204);
      expect(await ownerPrisma.pushDevice.count()).toBe(1);

      for (let i = 0; i < 12; i += 1) {
        await as(person).post(devices, {
          token: `${TOKEN}-${String(i).padStart(2, '0')}`,
          platform: 'IOS',
        });
      }
      expect(await ownerPrisma.pushDevice.count({ where: { userId: person.id } })).toBe(10);
      await as(other).post(`${devices}/unregister`, { token: TOKEN });
      expect(await ownerPrisma.pushDevice.count({ where: { userId: other.id } })).toBe(0);
    });
  });

  describe('reminders', () => {
    it('reminds before a membership ends and after, once, from the reminder hour', async () => {
      const sub = await sell(memberId);
      await setDates(sub, addDays(today(), -20), addDays(today(), 7));
      await remind(early());
      expect(await notificationsOf()).toEqual([]);
      await remind();
      await remind(); // a rerun sends nothing new
      let rows = await notificationsOf();
      expect(rows.map((n) => [n.type, n.title])).toEqual([
        ['MEMBERSHIP_EXPIRING', 'Your Iron Temple membership ends in 7 days'],
      ]);
      expect(rows[0]?.deliveries.map((d) => d.channel)).toEqual(['EMAIL', 'PUSH']);

      const lapsed = await linkedMember(await createUser(app));
      const old = await sell(lapsed);
      await setDates(old, addDays(today(), -31), addDays(today(), -1));
      await remind();
      rows = await notificationsOf({ type: 'MEMBERSHIP_EXPIRED' });
      expect(rows).toHaveLength(1);
      expect(rows[0]?.memberId).toBe(lapsed);
    });

    it('skips the "membership has ended" notice when the gym turns it off', async () => {
      const old = await sell(memberId);
      await setDates(old, addDays(today(), -31), addDays(today(), -1));
      await settings({ expiredNotice: false });
      await remind();
      expect(await notificationsOf()).toEqual([]);
    });

    it('stays quiet for renewed members and when the gym turns reminders off', async () => {
      const sub = await sell(memberId);
      await setDates(sub, addDays(today(), -20), addDays(today(), 1));
      await sell(memberId, { startDate: addDays(today(), 2) }); // renewed
      await remind();
      expect(await notificationsOf()).toEqual([]);

      const other = await linkedMember(await createUser(app));
      const s2 = await sell(other);
      await setDates(s2, addDays(today(), -20), addDays(today(), 1));
      expect((await settings({ expiryReminders: false })).status).toBe(200);
      await remind();
      expect(await notificationsOf()).toEqual([]);
      await settings({ expiryReminders: true, expiryReminderDays: [1] });
      await remind();
      expect((await notificationsOf()).map((n) => n.title)).toEqual([
        'Your Iron Temple membership ends tomorrow',
      ]);
    });

    it('reminds about money due once per interval while it is due', async () => {
      const sub = await sell(memberId); // 100000 due
      await remind();
      expect(await notificationsOf({ type: 'PAYMENT_DUE' })).toEqual([]); // sold today
      const soldAt = (days: number) =>
        ownerPrisma.memberSubscription.update({
          where: { id: sub },
          data: { createdAt: new Date(morning().getTime() - days * 86_400_000) },
        });
      await soldAt(8);
      await remind();
      await remind();
      let due = await notificationsOf({ type: 'PAYMENT_DUE' });
      expect(due).toHaveLength(1);
      expect(due[0]?.body).toBe('₹1,000.00 is still due for ' + due[0]?.body.split(' for ')[1]);
      await soldAt(15);
      await remind();
      expect(await notificationsOf({ type: 'PAYMENT_DUE' })).toHaveLength(2);
      await pay(sub, 100000);
      await soldAt(22);
      await remind();
      due = await notificationsOf({ type: 'PAYMENT_DUE' });
      expect(due).toHaveLength(2);
    });

    it('sends owners and managers a digest of their own branches', async () => {
      await settings({ staffDigest: 'DAILY' });
      const second = await addBranch(app, owner, gymId, 'Second');
      const local = await createUser(app);
      await addStaff(app, owner, gymId, local, 'MANAGER', [second]);
      const sub = await sell(memberId); // money due at the main branch
      await setDates(sub, addDays(today(), -20), addDays(today(), 3));
      await remind();
      await remind();
      const digests = await notificationsOf({ type: 'STAFF_DIGEST' });
      expect(digests.map((d) => d.userId).sort()).toEqual([owner.id, local.id].sort());
      const ownerDigest = digests.find((d) => d.userId === owner.id);
      expect(ownerDigest?.body).toContain('Memberships ending in the next 7 days: 1');
      expect(ownerDigest?.body).toContain('Sales with money due: 1 (₹1,000.00)');
      expect(ownerDigest?.body).toContain('Unpaid salaries for');
      expect(ownerDigest?.deliveries.map((d) => d.channel)).toEqual(['EMAIL']);
      const localDigest = digests.find((d) => d.userId === local.id);
      expect(localDigest?.body).toContain('Memberships ending in the next 7 days: 0');
      expect(localDigest?.body).toContain('Sales with money due: 0');

      await settings({ staffDigest: 'OFF' });
      await ownerPrisma.notification.deleteMany({ where: { type: 'STAFF_DIGEST' } });
      await remind();
      expect(await notificationsOf({ type: 'STAFF_DIGEST' })).toEqual([]);
    });

    it('deletes inbox entries past the retention period', async () => {
      await pay(await sell(memberId), 1000);
      await ownerPrisma.notification.updateMany({
        data: { createdAt: new Date(Date.now() - 181 * 86_400_000) },
      });
      await remind();
      expect(await ownerPrisma.notification.count()).toBe(0);
      expect(await ownerPrisma.notificationDelivery.count()).toBe(0);
    });
  });

  describe('activity', () => {
    it('tells members about PT sessions logged and voided, unless the gym turns it off', async () => {
      const trainer = await addTrainer(app, owner, gymId);
      const pkg = await as(owner).post(g('/pt-packages'), {
        name: '10 PT',
        sessionCount: 10,
        validityDays: 30,
        pricePaise: 100000,
      });
      const credit = await as(owner).post(g(`/members/${memberId}/pt-credits`), {
        packageId: (dataOf(pkg) as { id: string }).id,
        trainerStaffId: trainer.staffId,
      });
      const creditId = (dataOf(credit) as { id: string }).id;
      const logged = await as(trainer.user).post(g(`/pt-credits/${creditId}/sessions`));
      expect(logged.status).toBe(201);
      const sessionId = (dataOf(logged) as { sessions: { id: string }[] }).sessions[0]?.id;
      await as(owner).post(g(`/pt-credits/${creditId}/sessions/${sessionId}/void`), {
        reason: 'Mistake',
      });
      const box = await inbox(person);
      expect(box.data.map((n) => n.type)).toEqual(['PT_SESSION_VOIDED', 'PT_SESSION_LOGGED']);
      expect(box.data[1]?.body).toContain('9 sessions left');
      const rows = await notificationsOf({ type: 'PT_SESSION_LOGGED' });
      expect(rows[0]?.deliveries.map((d) => d.channel)).toEqual(['PUSH']);

      await settings({ ptActivity: false });
      await as(trainer.user).post(g(`/pt-credits/${creditId}/sessions`));
      expect((await inbox(person)).meta.total).toBe(2);
    });

    it('sends a desk check-in notice only when the gym turns it on', async () => {
      await sell(memberId);
      const checkIn = () => as(reception).post(g('/check-ins'), { memberId, branchId: mainBranch });
      expect((await checkIn()).status).toBe(201);
      expect(await notificationsOf({ type: 'CHECK_IN' })).toEqual([]);
      const second = await linkedMember(await createUser(app));
      await sell(second);
      await settings({ checkInNotice: true });
      const res = await as(reception).post(g('/check-ins'), {
        memberId: second,
        branchId: mainBranch,
      });
      expect(res.status).toBe(201);
      const rows = await notificationsOf({ type: 'CHECK_IN' });
      expect(rows).toHaveLength(1);
      expect(rows[0]?.body).toContain('You were checked in at Main Branch at');
    });
  });

  describe('inbox', () => {
    it('marks my notifications read, never anyone else’s', async () => {
      const sub = await sell(memberId);
      await pay(sub, 1000);
      await pay(sub, 1000);
      const box = await inbox(person);
      expect(box.meta.unreadCount).toBe(2);
      const first = box.data[0]?.id ?? '';
      const read = await as(person).post(`/api/v1/users/me/notifications/${first}/read`);
      expect(dataOf(read)).toMatchObject({ id: first });
      expect((dataOf(read) as { readAt: string | null }).readAt).not.toBeNull();
      expect((await inbox(person)).meta.unreadCount).toBe(1);
      expect((await inbox(person, '?unreadOnly=true')).data).toHaveLength(1);

      const stranger = await createUser(app);
      expect(
        errorOf(await as(stranger).post(`/api/v1/users/me/notifications/${first}/read`)).code,
      ).toBe('NOTIFICATION_NOT_FOUND');
      expect((await inbox(stranger)).meta.total).toBe(0);
      expect(
        errorOf(await as(owner).post(`/api/v1/users/me/notifications/${first}/read`)).code,
      ).toBe('NOTIFICATION_NOT_FOUND');

      const all = await as(person).post('/api/v1/users/me/notifications/read-all');
      expect(dataOf(all)).toEqual({ marked: 1 });
      expect((await inbox(person)).meta.unreadCount).toBe(0);
      expect((await request(app).get('/api/v1/users/me/notifications')).status).toBe(401);
    });
  });

  describe('gym settings and log', () => {
    it('owners and managers change gym-wide settings; validation and scope hold', async () => {
      expect(dataOf(await as(owner).get(g('/notification-settings')))).toEqual({
        expiryReminders: true,
        expiryReminderDays: [7, 1],
        expiredNotice: true,
        duesReminders: true,
        duesReminderIntervalDays: 7,
        ptActivity: true,
        checkInNotice: false,
        staffDigest: 'WEEKLY',
        reminderHour: 9,
      });
      const updated = await settings({ expiryReminderDays: [14, 3], reminderHour: 18 });
      expect(dataOf(updated)).toMatchObject({
        expiryReminderDays: [14, 3],
        reminderHour: 18,
        expiredNotice: true,
      });
      for (const bad of [
        { expiryReminderDays: [] },
        { expiryReminderDays: [3, 3] },
        { expiryReminderDays: [0] },
        { reminderHour: 24 },
        { duesReminderIntervalDays: 0 },
        { staffDigest: 'HOURLY' },
        {},
      ]) {
        expect((await settings(bad)).status).toBe(400);
      }
      expect(errorOf(await as(reception).get(g('/notification-settings'))).code).toBe(
        'INSUFFICIENT_ROLE',
      );
      const second = await addBranch(app, owner, gymId, 'Second');
      const local = await createUser(app);
      await addStaff(app, owner, gymId, local, 'MANAGER', [second]);
      expect(
        errorOf(await as(local).patch(g('/notification-settings'), { ptActivity: false })).code,
      ).toBe('BRANCH_RESTRICTED');
    });

    it("lists what members were sent, within the caller's branches", async () => {
      await pay(await sell(memberId), 1000);
      const second = await addBranch(app, owner, gymId, 'Second');
      const local = await createUser(app);
      await addStaff(app, owner, gymId, local, 'MANAGER', [second]);
      await settings({ staffDigest: 'DAILY' });
      await remind(); // digests: not part of the log

      const log = await as(owner).get(g('/notifications'));
      expect(log.status).toBe(200);
      expect(log.body).toMatchObject({
        meta: { total: 1 },
        data: [
          {
            type: 'PAYMENT_RECEIPT',
            member: { id: memberId },
            deliveries: [
              { channel: 'EMAIL', status: 'PENDING' },
              { channel: 'PUSH', status: 'PENDING' },
            ],
          },
        ],
      });
      expect(
        (
          await as(owner)
            .get(g(`/notifications?memberId=${memberId}`))
            .then((r) => r.body as { meta: { total: number } })
        ).meta.total,
      ).toBe(1);
      expect(
        ((await as(local).get(g('/notifications'))).body as { meta: { total: number } }).meta.total,
      ).toBe(0);
      expect(errorOf(await as(reception).get(g('/notifications'))).code).toBe('INSUFFICIENT_ROLE');
    });
  });
});
