import { logger } from '../../config/logger.js';
import { NotFoundError } from '../../utils/errors.js';
import { type PaginationMeta, toSkipTake } from '../../utils/pagination.js';
import * as gymsRepository from '../gyms/gyms.repository.js';
import { type GymData, toGymData } from '../gyms/gyms.types.js';
import type { GymStatusBody, ListGymsQuery } from './admin.validation.js';

export async function listGyms(
  query: ListGymsQuery,
): Promise<{ data: GymData[]; meta: PaginationMeta }> {
  const { items, total } = await gymsRepository.listGyms({
    status: query.status,
    search: query.q,
    ...toSkipTake(query),
  });
  return {
    data: items.map(toGymData),
    meta: { page: query.page, pageSize: query.pageSize, total },
  };
}

/** Suspending a gym blocks every staff request to it immediately (see requireGymPermission). */
export async function setGymStatus(
  adminUserId: string,
  gymId: string,
  input: GymStatusBody,
): Promise<GymData> {
  if (!(await gymsRepository.findGymById(gymId))) {
    throw new NotFoundError('Gym not found', 'GYM_NOT_FOUND');
  }
  const gym = await gymsRepository.updateGym(gymId, { status: input.status });
  // Audit trail until a dedicated audit-log table exists.
  logger.info({ audit: true, adminUserId, gymId, status: input.status }, 'Gym status changed');
  return toGymData(gym);
}
