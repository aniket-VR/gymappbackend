import { paginationQuery } from '../../utils/pagination.js';
import { z } from '../../utils/zod.js';

export const listGymsQuerySchema = z
  .object({
    status: z.enum(['ACTIVE', 'SUSPENDED']).optional(),
    q: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .optional()
      .openapi({ description: 'Search name or slug.' }),
    ...paginationQuery,
  })
  .strict();

export const gymStatusBodySchema = z
  .object({ status: z.enum(['ACTIVE', 'SUSPENDED']) })
  .strict()
  .openapi('GymStatusRequest');

export const gymParamsSchema = z.object({ gymId: z.uuid() });

export type ListGymsQuery = z.infer<typeof listGymsQuerySchema>;
export type GymStatusBody = z.infer<typeof gymStatusBodySchema>;
