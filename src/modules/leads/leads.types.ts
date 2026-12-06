import { toCalendarDate } from '../../utils/dates.js';
import { paginationMetaSchema } from '../../utils/pagination.js';
import { z } from '../../utils/zod.js';
import type { LeadRow, MyLeadRow } from './leads.repository.js';
import { leadKindSchema, leadStatusSchema } from './leads.validation.js';

/** A lead as the gym's staff see it. */
export const leadSchema = z
  .object({
    id: z.uuid(),
    branchId: z.uuid(),
    branchName: z.string(),
    kind: leadKindSchema,
    fullName: z.string(),
    phone: z.string(),
    email: z.string().nullable(),
    message: z.string().nullable(),
    preferredDate: z.iso.date().nullable(),
    status: leadStatusSchema,
    statusNote: z.string().nullable(),
    fromAppUser: z.boolean().openapi({ description: 'Sent by a signed-in GymConnect user.' }),
    member: z
      .object({ id: z.uuid(), fullName: z.string(), memberNumber: z.number().int() })
      .nullable(),
    handledBy: z.object({ userId: z.uuid(), fullName: z.string() }).nullable(),
    contactedAt: z.iso.datetime().nullable(),
    closedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .openapi('Lead');

/** An enquiry as the person who sent it sees it (no staff notes, no staff names). */
export const myEnquirySchema = z
  .object({
    id: z.uuid(),
    gymName: z.string().nullable(),
    branchName: z.string().nullable(),
    kind: leadKindSchema,
    fullName: z.string(),
    phone: z.string(),
    email: z.string().nullable(),
    message: z.string().nullable(),
    preferredDate: z.iso.date().nullable(),
    status: leadStatusSchema,
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .openapi('MyEnquiry');

export type LeadData = z.infer<typeof leadSchema>;
export type MyEnquiryData = z.infer<typeof myEnquirySchema>;

export function toLeadData(row: LeadRow): LeadData {
  return {
    id: row.id,
    branchId: row.branchId,
    branchName: row.branch.name,
    kind: row.kind,
    fullName: row.fullName,
    phone: row.phone,
    email: row.email,
    message: row.message,
    preferredDate: toCalendarDate(row.preferredDate),
    status: row.status,
    statusNote: row.statusNote,
    fromAppUser: row.userId !== null,
    member: row.member,
    handledBy: row.handledBy
      ? { userId: row.handledBy.id, fullName: row.handledBy.fullName }
      : null,
    contactedAt: row.contactedAt?.toISOString() ?? null,
    closedAt: row.closedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toMyEnquiryData(
  row: MyLeadRow,
  names: { gymName: string; branchName: string } | undefined,
): MyEnquiryData {
  return {
    id: row.id,
    gymName: names?.gymName ?? null,
    branchName: names?.branchName ?? null,
    kind: row.kind,
    fullName: row.fullName,
    phone: row.phone,
    email: row.email,
    message: row.message,
    preferredDate: toCalendarDate(row.preferredDate),
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export const responses = {
  lead: z.object({ data: leadSchema }),
  leads: z.object({ data: z.array(leadSchema), meta: paginationMetaSchema }),
  enquiry: z.object({ data: myEnquirySchema }),
  enquiries: z.object({ data: z.array(myEnquirySchema), meta: paginationMetaSchema }),
};
