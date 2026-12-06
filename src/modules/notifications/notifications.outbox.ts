import type { TenantDb } from '../../config/tenancy.js';
import { hasFeature, loadEntitlement } from '../billing/billing.entitlement.js';
import { enqueueDeliveries } from './notifications.queue.js';
import * as repository from './notifications.repository.js';
import { deliveryChannels } from './notifications.rules.js';
import type { NotificationContent } from './notifications.templates.js';

/**
 * Transactional outbox. `notify` writes the inbox entry and one delivery per channel in the
 * caller's transaction, so a notification exists exactly when the event it describes was
 * committed. After the transaction, `flush` asks the worker to send them now.
 *
 *   const outbox = new Outbox();
 *   const result = await withTenant(tenant, async (db) => { ...; await outbox.notify(db, ...); });
 *   outbox.flush();
 */
export class Outbox {
  private readonly queued: { id: string; gymId: string; attempts: number }[] = [];
  private readonly pushByGym = new Map<string, boolean>();

  /** Whether the gym's platform tier includes push notifications (looked up once per gym). */
  private async pushIncluded(db: TenantDb, gymId: string): Promise<boolean> {
    let included = this.pushByGym.get(gymId);
    if (included === undefined) {
      included = hasFeature(await loadEntitlement(db, gymId), 'PUSH_NOTIFICATIONS');
      this.pushByGym.set(gymId, included);
    }
    return included;
  }

  /**
   * Notifies one user. Nothing for suspended or missing users. Opt-outs drop channels (not the
   * inbox entry); receipts ignore them. Returns false when skipped or already sent (dedupe key).
   */
  async notify(
    db: TenantDb,
    input: {
      gymId: string;
      userId: string;
      memberId?: string | null;
      content: NotificationContent;
      dedupeKey?: string;
    },
  ): Promise<boolean> {
    // users has no RLS (it is not a tenant table).
    const user = await db.user.findUnique({
      where: { id: input.userId },
      select: { status: true, notifyEmail: true, notifyPush: true },
    });
    if (user?.status !== 'ACTIVE') return false;
    const created = await repository.insertNotification(db, {
      gymId: input.gymId,
      userId: input.userId,
      memberId: input.memberId ?? null,
      type: input.content.type,
      title: input.content.title,
      body: input.content.body,
      data: input.content.data,
      dedupeKey: input.dedupeKey ?? null,
    });
    if (!created) return false;
    let channels = deliveryChannels(input.content.type, user);
    // App push is a tier feature (email and the inbox are not).
    if (channels.includes('PUSH') && !(await this.pushIncluded(db, input.gymId))) {
      channels = channels.filter((channel) => channel !== 'PUSH');
    }
    if (channels.length > 0) {
      const deliveries = await repository.insertDeliveries(
        db,
        channels.map((channel) => ({
          gymId: input.gymId,
          notificationId: created.id,
          userId: input.userId,
          channel,
        })),
      );
      this.queued.push(...deliveries);
    }
    return true;
  }

  /** Notifies a member's linked app account, if any. */
  async notifyMember(
    db: TenantDb,
    input: { gymId: string; memberId: string; content: NotificationContent; dedupeKey?: string },
  ): Promise<boolean> {
    const member = await db.member.findUnique({
      where: { gymId_id: { gymId: input.gymId, id: input.memberId } },
      select: { userId: true },
    });
    if (!member?.userId) return false;
    return this.notify(db, { ...input, userId: member.userId });
  }

  /** After commit: queue the deliveries for immediate sending (fire and forget). */
  flush(): void {
    const batch = this.queued.splice(0);
    void enqueueDeliveries(batch);
  }
}
