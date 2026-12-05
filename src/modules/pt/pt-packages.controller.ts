import type { Request, RequestHandler } from 'express';
import { getTenant } from '../../middlewares/requireGymPermission.js';
import * as service from './pt-packages.service.js';
import type {
  CreatePtPackageBody,
  ListPtPackagesQuery,
  UpdatePtPackageBody,
} from './pt-packages.validation.js';

// `packageId` has been validated as a UUID by the route's params schema.
const packageIdOf = (req: Request) => req.params['packageId'] as string;

export const listPtPackages: RequestHandler = async (req, res) => {
  res.json(
    await service.listPtPackages(getTenant(req), req.query as unknown as ListPtPackagesQuery),
  );
};

export const getPtPackage: RequestHandler = async (req, res) => {
  res.json({ data: await service.getPtPackage(getTenant(req), packageIdOf(req)) });
};

export const createPtPackage: RequestHandler = async (req, res) => {
  const data = await service.createPtPackage(getTenant(req), req.body as CreatePtPackageBody);
  res.status(201).json({ data });
};

export const updatePtPackage: RequestHandler = async (req, res) => {
  const data = await service.updatePtPackage(
    getTenant(req),
    packageIdOf(req),
    req.body as UpdatePtPackageBody,
  );
  res.json({ data });
};
