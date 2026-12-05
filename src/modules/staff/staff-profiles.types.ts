import type { StaffProfile } from '../../generated/prisma/client.js';
import { z } from '../../utils/zod.js';

export const staffProfileSchema = z
  .object({
    staffId: z.uuid(),
    jobTitle: z.string().nullable(),
    employeeCode: z.string().nullable(),
    joinedOn: z.iso.date().nullable(),
    leftOn: z.iso.date().nullable(),
    emergencyContactName: z.string().nullable(),
    emergencyContactPhone: z.string().nullable(),
    notes: z.string().nullable(),
    updatedAt: z.iso.datetime().nullable().openapi({ description: 'null until first saved.' }),
  })
  .openapi('StaffProfile');

export type StaffProfileData = z.infer<typeof staffProfileSchema>;

/** DATE columns come back as UTC midnight; send them as plain YYYY-MM-DD. */
export const toCalendarDate = (date: Date | null) => date?.toISOString().slice(0, 10) ?? null;
export const fromCalendarDate = (value: string) => new Date(`${value}T00:00:00.000Z`);

/** Every staff member "has" a profile; before it is first saved, all fields are null. */
export function toStaffProfileData(
  staffId: string,
  profile: StaffProfile | null,
): StaffProfileData {
  return {
    staffId,
    jobTitle: profile?.jobTitle ?? null,
    employeeCode: profile?.employeeCode ?? null,
    joinedOn: toCalendarDate(profile?.joinedOn ?? null),
    leftOn: toCalendarDate(profile?.leftOn ?? null),
    emergencyContactName: profile?.emergencyContactName ?? null,
    emergencyContactPhone: profile?.emergencyContactPhone ?? null,
    notes: profile?.notes ?? null,
    updatedAt: profile?.updatedAt.toISOString() ?? null,
  };
}

export const staffProfileResponseSchema = z
  .object({ data: staffProfileSchema })
  .openapi('StaffProfileResponse');
