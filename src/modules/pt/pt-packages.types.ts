import type { PtPackage } from '../../generated/prisma/client.js';
import { splitInclusiveGst } from '../../utils/money.js';
import { paginationMetaSchema } from '../../utils/pagination.js';
import { z } from '../../utils/zod.js';
import { planStatusSchema } from '../plans/plans.validation.js';

export const ptPackageSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    description: z.string().nullable(),
    status: planStatusSchema,
    sessionCount: z.number().int(),
    validityDays: z.number().int(),
    pricePaise: z.number().int().openapi({ description: 'GST included.' }),
    gstRateBps: z.number().int(),
    taxBreakdown: z.object({ basePaise: z.number().int(), gstPaise: z.number().int() }),
    sortOrder: z.number().int(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .openapi('PtPackage');

export type PtPackageData = z.infer<typeof ptPackageSchema>;

export function toPtPackageData(pkg: PtPackage): PtPackageData {
  return {
    id: pkg.id,
    name: pkg.name,
    description: pkg.description,
    status: pkg.status,
    sessionCount: pkg.sessionCount,
    validityDays: pkg.validityDays,
    pricePaise: pkg.pricePaise,
    gstRateBps: pkg.gstRateBps,
    taxBreakdown: splitInclusiveGst(pkg.pricePaise, pkg.gstRateBps),
    sortOrder: pkg.sortOrder,
    createdAt: pkg.createdAt.toISOString(),
    updatedAt: pkg.updatedAt.toISOString(),
  };
}

export const ptPackageResponseSchema = z
  .object({ data: ptPackageSchema })
  .openapi('PtPackageResponse');
export const ptPackageListResponseSchema = z
  .object({ data: z.array(ptPackageSchema), meta: paginationMetaSchema })
  .openapi('PtPackageListResponse');
