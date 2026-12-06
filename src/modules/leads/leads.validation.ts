import { paginationQuery } from '../../utils/pagination.js';
import { z } from '../../utils/zod.js';

export const leadStatusSchema = z
  .enum(['NEW', 'CONTACTED', 'CONVERTED', 'CLOSED'])
  .openapi('LeadStatus', {
    description:
      'NEW -> CONTACTED -> CONVERTED (made a member) or CLOSED. A closed lead can be reopened.',
  });
export const leadKindSchema = z.enum(['ENQUIRY', 'TRIAL_VISIT']);

const calendarDate = z.iso.date().openapi({ example: '2026-04-01', description: 'YYYY-MM-DD' });

export const leadParamsSchema = z.object({ gymId: z.uuid(), leadId: z.uuid() });
export const myLeadParamsSchema = z.object({ leadId: z.uuid() });

export const listLeadsQuerySchema = z
  .object({
    status: leadStatusSchema.optional(),
    kind: leadKindSchema.optional(),
    branchId: z.uuid().optional(),
    search: z.string().trim().min(2).max(100).optional().openapi({
      description: 'Part of the name, phone or email.',
    }),
    ...paginationQuery,
  })
  .strict();

export const updateLeadBodySchema = z
  .object({
    status: z.enum(['CONTACTED', 'CLOSED']).optional().openapi({
      description: 'CONTACTED (also reopens a CLOSED lead) or CLOSED. Converting is separate.',
    }),
    note: z.string().trim().max(500).nullable().optional().openapi({
      description: 'Staff-only note; never shown to the person.',
    }),
  })
  .strict()
  .refine((body) => Object.keys(body).length > 0, 'at least one field is required')
  .openapi('UpdateLeadRequest');

export const convertLeadBodySchema = z
  .object({
    memberId: z.uuid().optional().openapi({
      description: 'Mark the lead as this existing member (no account is linked).',
    }),
    homeBranchId: z.uuid().optional().openapi({
      description:
        "Otherwise a new member is created from the lead; defaults to the lead's branch.",
    }),
    joinedOn: calendarDate.optional(),
  })
  .strict()
  .refine((b) => !(b.memberId && (b.homeBranchId || b.joinedOn)), {
    message: 'memberId cannot be combined with new-member fields',
    path: ['memberId'],
  })
  .openapi('ConvertLeadRequest');

export const listMyEnquiriesQuerySchema = z.object({ ...paginationQuery }).strict();

export type ListLeadsQuery = z.infer<typeof listLeadsQuerySchema>;
export type UpdateLeadBody = z.infer<typeof updateLeadBodySchema>;
export type ConvertLeadBody = z.infer<typeof convertLeadBodySchema>;
export type ListMyEnquiriesQuery = z.infer<typeof listMyEnquiriesQuerySchema>;
