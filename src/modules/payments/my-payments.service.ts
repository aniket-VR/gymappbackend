import { withUserContext } from '../../config/tenancy.js';
import { dateString } from '../../utils/dates.js';
import { NotFoundError } from '../../utils/errors.js';
import { type PaginationMeta, toSkipTake } from '../../utils/pagination.js';
import { paymentInclude } from './payments.repository.js';
import { type MyPaymentData, type ReceiptData, toReceiptData } from './payments.types.js';
import type { ListMyPaymentsQuery } from './payments.validation.js';

// User context: the member_self_read policies expose only the user's own rows; the filters on
// member.userId say the same thing explicitly. Voided receipts are not shown to members.

/** The user's own receipts across their gyms (or one membership), newest first. */
export async function listMyPayments(
  userId: string,
  query: ListMyPaymentsQuery,
): Promise<{ data: MyPaymentData[]; meta: PaginationMeta }> {
  const where = {
    voidedAt: null,
    member: { userId },
    ...(query.memberId ? { memberId: query.memberId } : {}),
  };
  const { items, total } = await withUserContext(userId, async (db) => ({
    items: await db.payment.findMany({
      where,
      orderBy: [{ paidAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        memberId: true,
        kind: true,
        receiptNo: true,
        amountPaise: true,
        method: true,
        paidOn: true,
        member: { select: { gym: { select: { name: true } } } },
        subscription: { select: { planName: true } },
        ptCredit: { select: { name: true } },
      },
      ...toSkipTake(query),
    }),
    total: await db.payment.count({ where }),
  }));
  return {
    data: items.map((row) => ({
      id: row.id,
      memberId: row.memberId,
      gymName: row.member.gym.name,
      kind: row.kind,
      receiptNo: row.receiptNo,
      itemName: row.subscription?.planName ?? row.ptCredit?.name ?? '',
      amountPaise: row.amountPaise,
      method: row.method,
      paidOn: dateString(row.paidOn),
    })),
    meta: { page: query.page, pageSize: query.pageSize, total },
  };
}

export async function getMyReceipt(userId: string, paymentId: string): Promise<ReceiptData> {
  const row = await withUserContext(userId, (db) =>
    db.payment.findFirst({
      where: { id: paymentId, voidedAt: null, member: { userId } },
      include: paymentInclude,
    }),
  );
  if (!row) throw new NotFoundError('Receipt not found', 'RECEIPT_NOT_FOUND');
  return toReceiptData(row);
}
