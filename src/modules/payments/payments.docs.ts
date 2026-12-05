import type { OpenAPIRegistry, RouteConfig } from '@asteasolutions/zod-to-openapi';
import { bearerAuth, errorResponses } from '../../utils/openapi.js';
import { z } from '../../utils/zod.js';
import { PAYMENT_BACKDATE_DAYS } from './payments.rules.js';
import {
  duesListResponseSchema,
  myPaymentListResponseSchema,
  paymentListResponseSchema,
  paymentResponseSchema,
  receiptResponseSchema,
} from './payments.types.js';
import {
  collectPaymentBodySchema,
  listDuesQuerySchema,
  listMyPaymentsQuerySchema,
  listPaymentsQuerySchema,
  MAX_LIST_RANGE_DAYS,
  myPaymentParamsSchema,
  paymentParamsSchema,
  refundBodySchema,
  voidPaymentBodySchema,
} from './payments.validation.js';

const json = <T>(schema: T) => ({ content: { 'application/json': { schema } } });
const gymParams = z.object({ gymId: z.uuid() });
const base = '/api/v1/gyms/{gymId}/payments';

const RECEIPTS =
  'Each gets the next gapless receipt number of its series and financial year (April-March), ' +
  "e.g. `IT/2026-27/000123` (refunds `IT/RF/2026-27/000004`), with the gym's legal name and " +
  `GSTIN as they are now. \`paidAt\` may be up to ${PAYMENT_BACKDATE_DAYS} days back.`;

export function registerPaymentsDocs(registry: OpenAPIRegistry): void {
  const staff: RouteConfig[] = [
    {
      method: 'post',
      path: base,
      summary: 'Record a payment for a sale · permission payments:collect',
      description:
        'For one subscription or PT credit (`subscriptionId` or `ptCreditId`). Installments are ' +
        'fine; a sale can never be overpaid (`409 AMOUNT_EXCEEDS_DUE`, `details[0].amountDuePaise`). ' +
        `\`409 SALE_CANCELLED\`. ${RECEIPTS}`,
      request: { params: gymParams, body: json(collectPaymentBodySchema) },
      responses: {
        201: { description: 'Recorded.', ...json(paymentResponseSchema) },
        ...errorResponses(400, 401, 403, 404, 409),
      },
    },
    {
      method: 'post',
      path: `${base}/refunds`,
      summary: 'Record a refund · permission payments:manage',
      description:
        'Money paid back to the member, up to what was paid for the sale ' +
        `(\`409 REFUND_EXCEEDS_PAID\`). Cancelled sales may be refunded. ${RECEIPTS}`,
      request: { params: gymParams, body: json(refundBodySchema) },
      responses: {
        201: { description: 'Recorded.', ...json(paymentResponseSchema) },
        ...errorResponses(400, 401, 403, 404, 409),
      },
    },
    {
      method: 'get',
      path: base,
      summary: 'List payments and refunds · permission payments:read',
      description:
        "Newest first, at the caller's branches, with live totals for the filters (day-end " +
        `cash-up). Dates are payment dates, at most ${MAX_LIST_RANGE_DAYS} days.`,
      request: { params: gymParams, query: listPaymentsQuerySchema },
      responses: {
        200: { description: 'Payments page.', ...json(paymentListResponseSchema) },
        ...errorResponses(400, 401, 403, 404),
      },
    },
    {
      method: 'get',
      path: `${base}/{paymentId}`,
      summary: 'Get a payment · permission payments:read',
      request: { params: paymentParamsSchema },
      responses: {
        200: { description: 'Payment.', ...json(paymentResponseSchema) },
        ...errorResponses(400, 401, 403, 404),
      },
    },
    {
      method: 'get',
      path: `${base}/{paymentId}/receipt`,
      summary: 'Printable receipt or refund voucher · permission payments:read',
      request: { params: paymentParamsSchema },
      responses: {
        200: { description: 'Receipt.', ...json(receiptResponseSchema) },
        ...errorResponses(400, 401, 403, 404),
      },
    },
    {
      method: 'post',
      path: `${base}/{paymentId}/void`,
      summary: 'Void a payment or refund entered by mistake · permission payments:manage',
      description:
        'It keeps its receipt number (print it as VOID) and leaves the balance. Voiding a payment ' +
        'that later refunds depend on answers `409 VOID_WOULD_UNBALANCE`: void the refund first. ' +
        '`409 PAYMENT_ALREADY_VOIDED`.',
      request: { params: paymentParamsSchema, body: json(voidPaymentBodySchema) },
      responses: {
        200: { description: 'Voided.', ...json(paymentResponseSchema) },
        ...errorResponses(400, 401, 403, 404, 409),
      },
    },
    {
      method: 'get',
      path: '/api/v1/gyms/{gymId}/dues',
      summary: 'Sales with money still due · permission payments:read',
      description:
        "Subscriptions and PT packages not cancelled and not fully paid, oldest first, at the caller's branches.",
      request: { params: gymParams, query: listDuesQuerySchema },
      responses: {
        200: { description: 'Dues page.', ...json(duesListResponseSchema) },
        ...errorResponses(400, 401, 403, 404),
      },
    },
  ];

  const memberApp: RouteConfig[] = [
    {
      method: 'get',
      path: '/api/v1/users/me/payments',
      summary: 'My receipts, newest first · signed-in user',
      description: 'Payments and refunds for my memberships; voided ones are not listed.',
      request: { query: listMyPaymentsQuerySchema },
      responses: {
        200: { description: 'Receipts page.', ...json(myPaymentListResponseSchema) },
        ...errorResponses(400, 401),
      },
    },
    {
      method: 'get',
      path: '/api/v1/users/me/payments/{paymentId}/receipt',
      summary: 'One of my receipts, ready to print · signed-in user',
      description: "`404 RECEIPT_NOT_FOUND` for anyone else's, and for voided receipts.",
      request: { params: myPaymentParamsSchema },
      responses: {
        200: { description: 'Receipt.', ...json(receiptResponseSchema) },
        ...errorResponses(400, 401, 404),
      },
    },
  ];

  const tagged: [RouteConfig[], string][] = [
    [staff, 'Payments'],
    [memberApp, 'Member app'],
  ];
  for (const [routes, tag] of tagged) {
    for (const route of routes) {
      registry.registerPath({ ...route, tags: [tag], security: bearerAuth });
    }
  }
}
