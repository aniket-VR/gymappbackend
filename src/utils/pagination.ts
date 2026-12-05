import { z } from './zod.js';

/** `?page=1&pageSize=20` query parameters shared by list endpoints. */
export const paginationQuery = {
  page: z.coerce.number().int().min(1).default(1).openapi({ example: 1 }),
  pageSize: z.coerce.number().int().min(1).max(100).default(20).openapi({ example: 20 }),
};

export interface Pagination {
  page: number;
  pageSize: number;
}

export function toSkipTake({ page, pageSize }: Pagination): { skip: number; take: number } {
  return { skip: (page - 1) * pageSize, take: pageSize };
}

export const paginationMetaSchema = z
  .object({ page: z.number().int(), pageSize: z.number().int(), total: z.number().int() })
  .openapi('PaginationMeta');

export type PaginationMeta = z.infer<typeof paginationMetaSchema>;
