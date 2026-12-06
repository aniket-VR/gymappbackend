import type { PlatformPlan } from '../../generated/prisma/client.js';
import { dateString } from '../../utils/dates.js';
import { paginationMetaSchema } from '../../utils/pagination.js';
import { z } from '../../utils/zod.js';
import type { Entitlement } from './billing.entitlement.js';
import type { InvoiceRow, RequestRow } from './billing.repository.js';
import { ACCESS_STATUSES, type LimitName } from './billing.rules.js';
import {
  billingCycleSchema,
  invoiceStatusSchema,
  platformFeatureSchema,
  requestStatusSchema,
} from './billing.validation.js';

const date = z.iso.date();
const person = z.object({ id: z.uuid(), fullName: z.string() }).nullable();

const limitsSchema = {
  maxBranches: z.number().int().nullable().openapi({ description: 'null = unlimited' }),
  maxActiveMembers: z.number().int().nullable(),
  maxStaff: z.number().int().nullable(),
  features: z.array(platformFeatureSchema),
};

export const platformPlanSchema = z
  .object({
    id: z.uuid(),
    code: z.string().openapi({ example: 'growth' }),
    name: z.string().openapi({ example: 'Growth' }),
    description: z.string().nullable(),
    ...limitsSchema,
    monthlyPricePaise: z.number().int().openapi({ description: 'GST included.' }),
    yearlyPricePaise: z.number().int().nullable(),
    gstRateBps: z.number().int(),
  })
  .openapi('PlatformPlan');

export const adminPlatformPlanSchema = platformPlanSchema
  .extend({
    status: z.enum(['ACTIVE', 'ARCHIVED']),
    isPublic: z.boolean(),
    isTrialDefault: z.boolean(),
    sortOrder: z.number().int(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .openapi('AdminPlatformPlan');

export type PlatformPlanData = z.infer<typeof platformPlanSchema>;
export type AdminPlatformPlanData = z.infer<typeof adminPlatformPlanSchema>;

export const toPlatformPlanData = (p: PlatformPlan): PlatformPlanData => ({
  id: p.id,
  code: p.code,
  name: p.name,
  description: p.description,
  maxBranches: p.maxBranches,
  maxActiveMembers: p.maxActiveMembers,
  maxStaff: p.maxStaff,
  features: p.features,
  monthlyPricePaise: p.monthlyPricePaise,
  yearlyPricePaise: p.yearlyPricePaise,
  gstRateBps: p.gstRateBps,
});

export const toAdminPlatformPlanData = (p: PlatformPlan): AdminPlatformPlanData => ({
  ...toPlatformPlanData(p),
  status: p.status,
  isPublic: p.isPublic,
  isTrialDefault: p.isTrialDefault,
  sortOrder: p.sortOrder,
  createdAt: p.createdAt.toISOString(),
  updatedAt: p.updatedAt.toISOString(),
});

const usageSchema = z.object({
  branches: z.number().int(),
  activeMembers: z
    .number()
    .int()
    .openapi({ description: 'Members with a current or upcoming subscription.' }),
  staff: z.number().int(),
});

export const billingStatusSchema = z
  .object({
    status: z.enum(ACCESS_STATUSES).openapi({
      description:
        'TRIAL / ACTIVE: normal. GRACE: access ended, everything still works until ' +
        'graceEndsOn. READ_ONLY: reads and exports only until an invoice is paid.',
    }),
    readOnly: z.boolean(),
    today: date.openapi({ description: 'In the platform billing time zone.' }),
    plan: z.object({ id: z.uuid(), code: z.string(), name: z.string(), ...limitsSchema }),
    trialStartOn: date,
    trialEndOn: date,
    accessEndsOn: date.nullable().openapi({ description: 'Last day of uninterrupted access.' }),
    graceDays: z.number().int(),
    graceEndsOn: date.nullable(),
    readOnlyFrom: date,
    usage: usageSchema.nullable().openapi({
      description: 'What counts against the limits. Only for `billing:read` (OWNER, MANAGER).',
    }),
  })
  .openapi('BillingStatus');

export type BillingStatusData = z.infer<typeof billingStatusSchema>;

export const toBillingStatusData = (
  e: Entitlement,
  usage: Record<LimitName, number> | null,
): BillingStatusData => ({
  status: e.status,
  readOnly: e.readOnly,
  today: e.today,
  plan: e.plan,
  trialStartOn: e.trialStartOn,
  trialEndOn: e.trialEndOn,
  accessEndsOn: e.accessEndsOn,
  graceDays: e.graceDays,
  graceEndsOn: e.graceEndsOn,
  readOnlyFrom: e.readOnlyFrom,
  usage,
});

const party = z.object({ name: z.string(), gstin: z.string().nullable() });

export const platformInvoiceSchema = z
  .object({
    id: z.uuid(),
    gymId: z.uuid(),
    gymName: z.string(),
    invoiceNo: z.string().openapi({ example: 'GC/2026-27/00001' }),
    status: invoiceStatusSchema,
    planId: z.uuid(),
    planName: z.string(),
    billingCycle: billingCycleSchema,
    periodStart: date,
    periodEnd: date,
    listPricePaise: z.number().int(),
    discountPaise: z.number().int(),
    discountReason: z.string().nullable(),
    totalPaise: z.number().int().openapi({ description: 'GST included.' }),
    gstRateBps: z.number().int(),
    taxablePaise: z.number().int(),
    gstPaise: z.number().int(),
    seller: party,
    buyer: party,
    issuedOn: date,
    dueOn: date,
    autoRenewal: z.boolean().openapi({ description: 'Issued automatically for the next period.' }),
    payment: z
      .object({
        paidOn: date,
        method: z.string(),
        reference: z.string().nullable(),
      })
      .nullable(),
    voided: z.object({ voidedAt: z.iso.datetime(), reason: z.string() }).nullable(),
    createdAt: z.iso.datetime(),
  })
  .openapi('PlatformInvoice');

export const adminPlatformInvoiceSchema = platformInvoiceSchema
  .extend({ issuedBy: person, paymentRecordedBy: person, voidedBy: person })
  .openapi('AdminPlatformInvoice');

export type PlatformInvoiceData = z.infer<typeof platformInvoiceSchema>;
export type AdminPlatformInvoiceData = z.infer<typeof adminPlatformInvoiceSchema>;

export const toPlatformInvoiceData = (i: InvoiceRow): PlatformInvoiceData => ({
  id: i.id,
  gymId: i.gymId,
  gymName: i.gym.name,
  invoiceNo: i.invoiceNo,
  status: i.status,
  planId: i.planId,
  planName: i.planName,
  billingCycle: i.billingCycle,
  periodStart: dateString(i.periodStart),
  periodEnd: dateString(i.periodEnd),
  listPricePaise: i.listPricePaise,
  discountPaise: i.discountPaise,
  discountReason: i.discountReason,
  totalPaise: i.totalPaise,
  gstRateBps: i.gstRateBps,
  taxablePaise: i.taxablePaise,
  gstPaise: i.gstPaise,
  seller: { name: i.sellerName, gstin: i.sellerGstin },
  buyer: { name: i.buyerName, gstin: i.buyerGstin },
  issuedOn: dateString(i.issuedOn),
  dueOn: dateString(i.dueOn),
  autoRenewal: i.autoRenewal,
  payment:
    i.paidOn && i.paymentMethod
      ? {
          paidOn: dateString(i.paidOn),
          method: i.paymentMethod,
          reference: i.paymentReference,
        }
      : null,
  voided:
    i.voidedAt && i.voidReason
      ? { voidedAt: i.voidedAt.toISOString(), reason: i.voidReason }
      : null,
  createdAt: i.createdAt.toISOString(),
});

export const toAdminPlatformInvoiceData = (i: InvoiceRow): AdminPlatformInvoiceData => ({
  ...toPlatformInvoiceData(i),
  issuedBy: i.issuedBy,
  paymentRecordedBy: i.paymentRecordedBy,
  voidedBy: i.voidedBy,
});

export const planRequestSchema = z
  .object({
    id: z.uuid(),
    gymId: z.uuid(),
    gymName: z.string(),
    plan: z.object({ id: z.uuid(), code: z.string(), name: z.string() }),
    billingCycle: billingCycleSchema,
    note: z.string().nullable(),
    status: requestStatusSchema,
    requestedBy: person,
    handledAt: z.iso.datetime().nullable(),
    declineReason: z.string().nullable(),
    invoiceId: z.uuid().nullable(),
    createdAt: z.iso.datetime(),
  })
  .openapi('PlatformPlanRequest');

export type PlanRequestData = z.infer<typeof planRequestSchema>;

export const toPlanRequestData = (r: RequestRow): PlanRequestData => ({
  id: r.id,
  gymId: r.gymId,
  gymName: r.gym.name,
  plan: r.plan,
  billingCycle: r.billingCycle,
  note: r.note,
  status: r.status,
  requestedBy: r.requestedBy,
  handledAt: r.handledAt?.toISOString() ?? null,
  declineReason: r.declineReason,
  invoiceId: r.invoiceId,
  createdAt: r.createdAt.toISOString(),
});

export const adminGymBillingSchema = billingStatusSchema
  .extend({
    usage: usageSchema,
    gym: z.object({ id: z.uuid(), name: z.string(), status: z.enum(['ACTIVE', 'SUSPENDED']) }),
    trialPlanId: z.uuid(),
  })
  .openapi('AdminGymBilling');

export type AdminGymBillingData = z.infer<typeof adminGymBillingSchema>;

export const responses = {
  status: z.object({ data: billingStatusSchema }).openapi('BillingStatusResponse'),
  plans: z.object({ data: z.array(platformPlanSchema) }).openapi('PlatformPlanListResponse'),
  invoice: z.object({ data: platformInvoiceSchema }).openapi('PlatformInvoiceResponse'),
  invoices: z
    .object({ data: z.array(platformInvoiceSchema), meta: paginationMetaSchema })
    .openapi('PlatformInvoiceListResponse'),
  request: z.object({ data: planRequestSchema }).openapi('PlatformPlanRequestResponse'),
  requests: z
    .object({ data: z.array(planRequestSchema), meta: paginationMetaSchema })
    .openapi('PlatformPlanRequestListResponse'),
  adminPlan: z.object({ data: adminPlatformPlanSchema }).openapi('AdminPlatformPlanResponse'),
  adminPlans: z
    .object({ data: z.array(adminPlatformPlanSchema) })
    .openapi('AdminPlatformPlanListResponse'),
  adminInvoice: z
    .object({ data: adminPlatformInvoiceSchema })
    .openapi('AdminPlatformInvoiceResponse'),
  adminInvoices: z
    .object({ data: z.array(adminPlatformInvoiceSchema), meta: paginationMetaSchema })
    .openapi('AdminPlatformInvoiceListResponse'),
  adminGymBilling: z.object({ data: adminGymBillingSchema }).openapi('AdminGymBillingResponse'),
};
