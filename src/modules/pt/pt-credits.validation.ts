import { paginationQuery } from '../../utils/pagination.js';
import { z } from '../../utils/zod.js';
import { MAX_DISCOUNT_BPS_WITHOUT_APPROVAL } from '../subscriptions/subscriptions.validation.js';

/** How far a PT package sale may be back-dated or scheduled ahead. */
export const PT_START_WINDOW = { pastDays: 30, futureDays: 90 } as const;

const calendarDate = z.iso.date().openapi({ example: '2026-04-01', description: 'YYYY-MM-DD' });
const trainerField = z.uuid().openapi({
  description: "The trainer's staff id. Must be active, with a trainer profile, at the branch.",
});

export const sellPtPackageBodySchema = z
  .object({
    packageId: z.uuid(),
    trainerStaffId: trainerField,
    branchId: z
      .uuid()
      .optional()
      .openapi({ description: "Selling branch; defaults to the member's home branch." }),
    startDate: calendarDate.optional().openapi({
      description: `Defaults to today. Between ${PT_START_WINDOW.pastDays} days ago and ${PT_START_WINDOW.futureDays} days ahead.`,
    }),
    discountPaise: z
      .number()
      .int()
      .min(0)
      .max(100_000_000)
      .default(0)
      .openapi({
        description: `Above ${MAX_DISCOUNT_BPS_WITHOUT_APPROVAL / 100}% needs discounts:unlimited.`,
      }),
    discountReason: z.string().trim().min(1).max(200).optional(),
  })
  .strict()
  .refine((body) => body.discountPaise === 0 || body.discountReason !== undefined, {
    path: ['discountReason'],
    message: 'is required when giving a discount',
  })
  .openapi('SellPtPackageRequest');

export const trainerBodySchema = z
  .object({ trainerStaffId: trainerField })
  .strict()
  .openapi('PtTrainerRequest');

export const logSessionBodySchema = z
  .object({
    sessionDate: calendarDate
      .optional()
      .openapi({ description: 'Defaults to today. Up to 7 days back; never in the future.' }),
    notes: z
      .string()
      .trim()
      .min(1)
      .max(1000)
      .optional()
      .openapi({ description: 'Workout notes. Staff-only.', example: 'Legs; squat 3x8 @ 60 kg' }),
  })
  .strict()
  .openapi('LogPtSessionRequest');

export const voidSessionBodySchema = z
  .object({ reason: z.string().trim().min(1).max(300).openapi({ example: 'Logged twice' }) })
  .strict()
  .openapi('VoidPtSessionRequest');

export const creditParamsSchema = z.object({ gymId: z.uuid(), creditId: z.uuid() });
export const sessionParamsSchema = z.object({
  gymId: z.uuid(),
  creditId: z.uuid(),
  sessionId: z.uuid(),
});

export const listCreditsQuerySchema = z.object({ ...paginationQuery }).strict();

export type SellPtPackageBody = z.infer<typeof sellPtPackageBodySchema>;
export type TrainerBody = z.infer<typeof trainerBodySchema>;
export type LogSessionBody = z.infer<typeof logSessionBodySchema>;
export type VoidSessionBody = z.infer<typeof voidSessionBodySchema>;
export type ListCreditsQuery = z.infer<typeof listCreditsQuerySchema>;
