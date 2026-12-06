import { paginationQuery } from '../../utils/pagination.js';
import { z } from '../../utils/zod.js';
import {
  DEFAULT_INACTIVE_DAYS,
  DEFAULT_RENEWAL_GRACE_DAYS,
  MAX_INACTIVE_DAYS,
  MAX_RENEWAL_GRACE_DAYS,
  MAX_REPORT_RANGE_DAYS,
  rangeProblem,
  REPORT_GROUPS,
} from './reports.rules.js';

const calendarDate = z.iso.date().openapi({ example: '2026-11-01', description: 'YYYY-MM-DD' });

const branchId = z.uuid().optional().openapi({
  description:
    'One branch; default every branch you can see. Out of your scope: 403 BRANCH_RESTRICTED.',
});

const format = z
  .enum(['json', 'csv'])
  .default('json')
  .openapi({ description: 'csv: download the rows as a spreadsheet (amounts in rupees).' });

const rangeFields = {
  branchId,
  from: calendarDate.optional().openapi({
    description: "First day (inclusive). Default: the first of `to`'s month.",
  }),
  to: calendarDate.optional().openapi({
    description: `Last day (inclusive). Default: today. At most ${MAX_REPORT_RANGE_DAYS} days after from.`,
  }),
};

const groupBy = z.enum(REPORT_GROUPS).optional().openapi({
  description:
    'Period size. Default: day up to 31 days, week up to 92, else month. Weeks start on Monday.',
});

function checkRange(
  query: { from?: string | undefined; to?: string | undefined },
  ctx: z.RefinementCtx,
) {
  const problem = rangeProblem(query.from, query.to);
  if (problem) ctx.addIssue({ code: 'custom', path: ['to'], message: problem });
}

export const reportParamsSchema = z.object({ gymId: z.uuid() });

export const dashboardQuerySchema = z.object({ branchId }).strict();

export const periodReportQuerySchema = z
  .object({ ...rangeFields, groupBy, format })
  .strict()
  .superRefine(checkRange);

export const rangeReportQuerySchema = z
  .object({ ...rangeFields, format })
  .strict()
  .superRefine(checkRange);

export const membershipsQuerySchema = z
  .object({
    ...rangeFields,
    groupBy,
    graceDays: z.coerce
      .number()
      .int()
      .min(0)
      .max(MAX_RENEWAL_GRACE_DAYS)
      .default(DEFAULT_RENEWAL_GRACE_DAYS)
      .openapi({
        description:
          'Gap allowed between a subscription ending and the next starting for it to count as a renewal (0: the next day); longer gaps are returns.',
      }),
    format,
  })
  .strict()
  .superRefine(checkRange);

export const inactiveMembersQuerySchema = z
  .object({
    branchId,
    days: z.coerce
      .number()
      .int()
      .min(1)
      .max(MAX_INACTIVE_DAYS)
      .default(DEFAULT_INACTIVE_DAYS)
      .openapi({
        description: 'Members with a running membership who have not come in for this many days.',
      }),
    ...paginationQuery,
    format,
  })
  .strict();

export type DashboardQuery = z.infer<typeof dashboardQuerySchema>;
export type PeriodReportQuery = z.infer<typeof periodReportQuerySchema>;
export type RangeReportQuery = z.infer<typeof rangeReportQuerySchema>;
export type MembershipsQuery = z.infer<typeof membershipsQuerySchema>;
export type InactiveMembersQuery = z.infer<typeof inactiveMembersQuerySchema>;
