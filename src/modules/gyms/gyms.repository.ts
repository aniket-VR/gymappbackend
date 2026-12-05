import { type Db, prisma } from '../../config/database.js';
import type { Gym, GymStatus, Prisma } from '../../generated/prisma/client.js';

// `gyms` is the tenant registry and is not under Row-Level Security (like `users`). It is only
// read by id after requireGymPermission has authorized the caller, or by platform admins.

export function findGymById(id: string, db: Db = prisma): Promise<Gym | null> {
  return db.gym.findUnique({ where: { id } });
}

export function findGymBySlug(slug: string, db: Db = prisma): Promise<Gym | null> {
  return db.gym.findUnique({ where: { slug } });
}

export function countGymsCreatedBy(userId: string): Promise<number> {
  return prisma.gym.count({ where: { createdById: userId } });
}

export function createGym(data: Prisma.GymUncheckedCreateInput, db: Db = prisma): Promise<Gym> {
  return db.gym.create({ data });
}

export function updateGym(id: string, data: Prisma.GymUpdateInput, db: Db = prisma): Promise<Gym> {
  return db.gym.update({ where: { id }, data });
}

export async function listGyms(filter: {
  status?: GymStatus;
  search?: string;
  skip: number;
  take: number;
}): Promise<{ items: Gym[]; total: number }> {
  const where: Prisma.GymWhereInput = {
    ...(filter.status ? { status: filter.status } : {}),
    ...(filter.search
      ? {
          OR: [
            { name: { contains: filter.search, mode: 'insensitive' } },
            { slug: { contains: filter.search, mode: 'insensitive' } },
          ],
        }
      : {}),
  };
  const [items, total] = await Promise.all([
    prisma.gym.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: filter.skip,
      take: filter.take,
    }),
    prisma.gym.count({ where }),
  ]);
  return { items, total };
}
