import type { Request, RequestHandler } from 'express';
import { getTenant } from '../../middlewares/requireGymPermission.js';
import * as trainersService from './trainers.service.js';
import type {
  CreateTrainerProfileBody,
  ListTrainersQuery,
  UpdateTrainerProfileBody,
} from './trainers.validation.js';

// `staffId` has been validated as a UUID by the route's params schema.
const staffIdOf = (req: Request) => req.params['staffId'] as string;

export const listTrainers: RequestHandler = async (req, res) => {
  const query = req.query as unknown as ListTrainersQuery;
  res.json(await trainersService.listTrainers(getTenant(req), query));
};

export const getTrainerProfile: RequestHandler = async (req, res) => {
  res.json({ data: await trainersService.getTrainerProfile(getTenant(req), staffIdOf(req)) });
};

export const createTrainerProfile: RequestHandler = async (req, res) => {
  const data = await trainersService.createTrainerProfile(
    getTenant(req),
    staffIdOf(req),
    req.body as CreateTrainerProfileBody,
  );
  res.status(201).json({ data });
};

export const updateTrainerProfile: RequestHandler = async (req, res) => {
  const data = await trainersService.updateTrainerProfile(
    getTenant(req),
    staffIdOf(req),
    req.body as UpdateTrainerProfileBody,
  );
  res.json({ data });
};

export const deleteTrainerProfile: RequestHandler = async (req, res) => {
  await trainersService.deleteTrainerProfile(getTenant(req), staffIdOf(req));
  res.status(204).end();
};
