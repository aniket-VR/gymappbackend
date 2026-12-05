import { daysBetween } from '../../utils/dates.js';
import { paginationQuery } from '../../utils/pagination.js';
import { z } from '../../utils/zod.js';

/** Longest date range one check-in list query may cover. */
export const MAX_LIST_RANGE_DAYS = 366;

const calendarDate = z.iso.date().openapi({ example: '2026-04-01', description: 'YYYY-MM-DD' });
const reason = z.string().trim().min(1).max(300);

export const checkInBodySchema = z
  .object({
    memberId: z.uuid(),
    branchId: z.uuid().openapi({ description: 'Where the member is checking in.' }),
    overrideReason: reason.optional().openapi({
      description:
        'Lets in a member the rules refuse (attendance:manage). Recorded with the refusal. ' +
        'Ignored when the member may check in anyway.',
      example: 'Paid renewal in cash; to be entered tomorrow',
    }),
  })
  .strict()
  .openapi('CheckInRequest');

export const eligibilityQuerySchema = z.object({ memberId: z.uuid(), branchId: z.uuid() }).strict();

export const codeQuerySchema = z.object({ branchId: z.uuid() }).strict();

export const voidCheckInBodySchema = z
  .object({ reason: reason.openapi({ example: 'Checked in the wrong member' }) })
  .strict()
  .openapi('VoidCheckInRequest');

export const checkInParamsSchema = z.object({ gymId: z.uuid(), checkInId: z.uuid() });

const dateRange = <T extends { from?: string | undefined; to?: string | undefined }>(
  query: T,
  ctx: z.RefinementCtx,
) => {
  if (query.from && query.to) {
    if (query.from > query.to) {
      ctx.addIssue({ code: 'custom', path: ['to'], message: 'must not be before from' });
    } else if (daysBetween(query.from, query.to) >= MAX_LIST_RANGE_DAYS) {
      ctx.addIssue({
        code: 'custom',
        path: ['to'],
        message: `range must be at most ${MAX_LIST_RANGE_DAYS} days`,
      });
    }
  }
};

export const listCheckInsQuerySchema = z
  .object({
    branchId: z.uuid().optional(),
    memberId: z.uuid().optional(),
    from: calendarDate.optional().openapi({ description: 'First visit date (inclusive).' }),
    to: calendarDate.optional().openapi({ description: 'Last visit date (inclusive).' }),
    status: z
      .enum(['LIVE', 'VOIDED', 'ALL'])
      .default('LIVE')
      .openapi({ description: 'LIVE (default): not voided.' }),
    ...paginationQuery,
  })
  .strict()
  .superRefine(dateRange);

export const selfCheckInBodySchema = z
  .object({
    code: z
      .string()
      .min(1)
      .max(200)
      .openapi({ description: 'The text of the QR code shown at the branch.' }),
  })
  .strict()
  .openapi('SelfCheckInRequest');

export const listMyCheckInsQuerySchema = z
  .object({
    memberId: z
      .uuid()
      .optional()
      .openapi({ description: 'One of my memberships (member ids from /users/me/memberships).' }),
    ...paginationQuery,
  })
  .strict();

export type CheckInBody = z.infer<typeof checkInBodySchema>;
export type EligibilityQuery = z.infer<typeof eligibilityQuerySchema>;
export type CodeQuery = z.infer<typeof codeQuerySchema>;
export type VoidCheckInBody = z.infer<typeof voidCheckInBodySchema>;
export type ListCheckInsQuery = z.infer<typeof listCheckInsQuerySchema>;
export type SelfCheckInBody = z.infer<typeof selfCheckInBodySchema>;
export type ListMyCheckInsQuery = z.infer<typeof listMyCheckInsQuerySchema>;
