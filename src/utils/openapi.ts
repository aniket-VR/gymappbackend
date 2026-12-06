import type { ResponseConfig } from '@asteasolutions/zod-to-openapi';
import { z } from './zod.js';

/** Shared OpenAPI building blocks for module `*.docs.ts` files. */

export const errorResponseSchema = z
  .object({
    error: z.object({
      code: z.string().openapi({ example: 'VALIDATION_ERROR' }),
      message: z.string().openapi({ example: 'Request validation failed' }),
      details: z
        .array(z.record(z.string(), z.unknown()))
        .optional()
        .openapi({ description: 'Present on validation errors.' }),
      requestId: z.string().openapi({ example: '4f0c1f0e-6c3a-4a56-9a7b-0d5f6f3d2f11' }),
    }),
  })
  .openapi('ErrorResponse');

const ERROR_DESCRIPTIONS = {
  400: 'The request is invalid (see `error.code` and `error.details`).',
  401: 'Missing, invalid or expired credentials.',
  402: "The gym's GymConnect subscription has lapsed: it is read-only (`SUBSCRIPTION_READ_ONLY`).",
  403: 'Authenticated but not allowed (see `error.code`, e.g. `INSUFFICIENT_ROLE`).',
  404: 'Not found, or not visible to you (e.g. `GYM_NOT_FOUND`).',
  409: 'Conflicts with existing data (e.g. `EMAIL_TAKEN`).',
  429: 'Rate limit exceeded. Retry after the `Retry-After` header.',
} as const;

export type ErrorStatus = keyof typeof ERROR_DESCRIPTIONS;

export function errorResponses(...statuses: ErrorStatus[]): Record<number, ResponseConfig> {
  return Object.fromEntries(
    statuses.map((status) => [
      status,
      {
        description: ERROR_DESCRIPTIONS[status],
        content: { 'application/json': { schema: errorResponseSchema } },
      },
    ]),
  );
}

/** Security requirement for endpoints that need `Authorization: Bearer <access token>`. */
export const bearerAuth = [{ bearerAuth: [] }];
