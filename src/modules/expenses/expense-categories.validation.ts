import { z } from '../../utils/zod.js';
import { planStatusSchema } from '../plans/plans.validation.js';

/** Most active categories one gym may have. */
export const MAX_ACTIVE_EXPENSE_CATEGORIES = 50;

const nameField = z.string().trim().min(1).max(60).openapi({ example: 'Water' });
const sortOrderField = z.number().int().min(0).max(9999);

export const createCategoryBodySchema = z
  .object({ name: nameField, sortOrder: sortOrderField.default(100) })
  .strict()
  .openapi('CreateExpenseCategoryRequest');

export const updateCategoryBodySchema = z
  .object({
    name: nameField.optional(),
    sortOrder: sortOrderField.optional(),
    status: planStatusSchema
      .optional()
      .openapi({ description: 'ARCHIVED hides it for new expenses. Not for system categories.' }),
  })
  .strict()
  .refine((body) => Object.keys(body).length > 0, 'at least one field is required')
  .openapi('UpdateExpenseCategoryRequest');

export const categoryParamsSchema = z.object({ gymId: z.uuid(), categoryId: z.uuid() });
export const listCategoriesQuerySchema = z.object({ status: planStatusSchema.optional() }).strict();

export type CreateCategoryBody = z.infer<typeof createCategoryBodySchema>;
export type UpdateCategoryBody = z.infer<typeof updateCategoryBodySchema>;
export type ListCategoriesQuery = z.infer<typeof listCategoriesQuerySchema>;
