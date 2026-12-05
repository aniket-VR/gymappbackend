import type { Express } from 'express';
import request from 'supertest';
import { expect } from 'vitest';
import { prisma } from '../../src/config/database.js';
import { dataOf, registerMobileUser } from './auth-helpers.js';

export interface TestUser {
  id: string;
  email: string;
  token: string;
  auth: string;
}

/** Registers a user and marks their email verified (users is not an RLS table). */
export async function createUser(app: Express): Promise<TestUser> {
  const session = await registerMobileUser(app);
  await prisma.user.update({
    where: { id: session.user.id },
    data: { emailVerifiedAt: new Date() },
  });
  return {
    id: session.user.id,
    email: session.email,
    token: session.accessToken,
    auth: `Bearer ${session.accessToken}`,
  };
}

export const branchInput = (name = 'Main Branch') => ({
  name,
  addressLine1: '12 Karve Road',
  city: 'Pune',
  state: 'Maharashtra',
  postalCode: '411038',
});

/** Creates a gym owned by `owner`; returns its id and first branch id. */
export async function createGym(app: Express, owner: TestUser, name = 'Iron Temple') {
  const res = await request(app)
    .post('/api/v1/gyms')
    .set('Authorization', owner.auth)
    .send({ name, branch: branchInput() });
  expect(res.status).toBe(201);
  const data = dataOf(res) as { gym: { id: string }; branch: { id: string } };
  return { gymId: data.gym.id, branchId: data.branch.id };
}

export async function addBranch(app: Express, actor: TestUser, gymId: string, name: string) {
  const res = await request(app)
    .post(`/api/v1/gyms/${gymId}/branches`)
    .set('Authorization', actor.auth)
    .send(branchInput(name));
  expect(res.status).toBe(201);
  return (dataOf(res) as { id: string }).id;
}

/** Adds `user` to the gym's staff via the API; returns the staff id. */
export async function addStaff(
  app: Express,
  actor: TestUser,
  gymId: string,
  user: TestUser,
  role: string,
  branchIds?: string[],
) {
  const res = await request(app)
    .post(`/api/v1/gyms/${gymId}/staff`)
    .set('Authorization', actor.auth)
    .send({ email: user.email, role, ...(branchIds ? { branchIds } : {}) });
  expect(res.status).toBe(201);
  return (dataOf(res) as { id: string }).id;
}

/** Looks up a user's staff id in a gym through the staff list (as `actor`). */
export async function staffIdOf(app: Express, actor: TestUser, gymId: string, userId: string) {
  const res = await request(app)
    .get(`/api/v1/gyms/${gymId}/staff?pageSize=100`)
    .set('Authorization', actor.auth);
  const staff = (res.body as { data: { id: string; userId: string }[] }).data.find(
    (s) => s.userId === userId,
  );
  if (!staff) throw new Error('staff member not found');
  return staff.id;
}

let phoneCounter = 0;

/** Registers a gym member via the API; returns the member id. */
export async function createMember(
  app: Express,
  actor: TestUser,
  gymId: string,
  homeBranchId: string,
  extra: Record<string, unknown> = {},
) {
  phoneCounter += 1;
  const res = await request(app)
    .post(`/api/v1/gyms/${gymId}/members`)
    .set('Authorization', actor.auth)
    .send({
      fullName: `Member ${phoneCounter}`,
      phone: `+9198${String(phoneCounter).padStart(8, '0')}`,
      homeBranchId,
      ...extra,
    });
  expect(res.status).toBe(201);
  return (dataOf(res) as { id: string }).id;
}

/** Creates a membership plan via the API; returns the plan id. */
export async function createPlan(
  app: Express,
  actor: TestUser,
  gymId: string,
  extra: Record<string, unknown> = {},
) {
  const res = await request(app)
    .post(`/api/v1/gyms/${gymId}/plans`)
    .set('Authorization', actor.auth)
    .send({
      name: `Plan ${Math.random().toString(36).slice(2, 10)}`,
      durationValue: 1,
      durationUnit: 'MONTH',
      pricePaise: 100000,
      ...extra,
    });
  expect(res.status).toBe(201);
  return (dataOf(res) as { id: string }).id;
}

/** Adds a new user as TRAINER staff with a trainer profile; returns the user and staff id. */
export async function addTrainer(
  app: Express,
  owner: TestUser,
  gymId: string,
  trainerBranchIds: string[] = [],
) {
  const user = await createUser(app);
  const staffId = await addStaff(app, owner, gymId, user, 'TRAINER');
  const res = await request(app)
    .post(`/api/v1/gyms/${gymId}/staff/${staffId}/trainer-profile`)
    .set('Authorization', owner.auth)
    .send({ branchIds: trainerBranchIds });
  expect(res.status).toBe(201);
  return { user, staffId };
}
