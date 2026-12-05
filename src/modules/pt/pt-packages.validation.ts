import { paginationQuery } from '../../utils/pagination.js';
import { z } from '../../utils/zod.js';
import { planStatusSchema } from '../plans/plans.validation.js';

// Limits mirror the CHECK constraints in the Phase 6b migration.
export const MAX_ACTIVE_PT_PACKAGES_PER_GYM = 100;

const int = (min: number, max: number) => z.number().int().min(min).max(max);

const nameField = z.string().trim().min(1).max(100).openapi({ example: '12 PT sessions' });
const sessionCountField = int(1, 500).openapi({ example: 12 });
const validityDaysField = int(1, 730).openapi({
  description: 'Days to use the sessions in, counted from the start date.',
  example: 60,
});
const pricePaiseField = int(0, 100_000_000).openapi({
  description: 'GST included, in paise.',
  example: 1200000,
});
const gstRateBpsField = int(0, 4000).openapi({ description: '1800 = 18%.', example: 1800 });
const sortOrderField = int(0, 9999);

export const createPtPackageBodySchema = z
  .object({
    name: nameField,
    description: z.string().trim().max(1000).optional(),
    sessionCount: sessionCountField,
    validityDays: validityDaysField,
    pricePaise: pricePaiseField,
    gstRateBps: gstRateBpsField.default(0),
    sortOrder: sortOrderField.default(0),
  })
  .strict()
  .openapi('CreatePtPackageRequest');

export const updatePtPackageBodySchema = z
  .object({
    name: nameField.optional(),
    description: z.string().trim().max(1000).nullable().optional(),
    status: planStatusSchema.optional(),
    sessionCount: sessionCountField.optional(),
    validityDays: validityDaysField.optional(),
    pricePaise: pricePaiseField.optional(),
    gstRateBps: gstRateBpsField.optional(),
    sortOrder: sortOrderField.optional(),
  })
  .strict()
  .refine((body) => Object.keys(body).length > 0, 'at least one field is required')
  .openapi('UpdatePtPackageRequest');

export const ptPackageParamsSchema = z.object({ gymId: z.uuid(), packageId: z.uuid() });

export const listPtPackagesQuerySchema = z
  .object({ status: planStatusSchema.default('ACTIVE'), ...paginationQuery })
  .strict();

export type CreatePtPackageBody = z.infer<typeof createPtPackageBodySchema>;
export type UpdatePtPackageBody = z.infer<typeof updatePtPackageBodySchema>;
export type ListPtPackagesQuery = z.infer<typeof listPtPackagesQuerySchema>;
