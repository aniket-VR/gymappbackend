import type { Request, RequestHandler } from 'express';
import { getTenant } from '../../middlewares/requireGymPermission.js';
import * as branchesService from './branches.service.js';
import type {
  CreateBranchBody,
  ListBranchesQuery,
  UpdateBranchBody,
} from './branches.validation.js';

// `branchId` has been validated as a UUID by the route's params schema.
const branchIdOf = (req: Request) => req.params['branchId'] as string;

export const listBranches: RequestHandler = async (req, res) => {
  const query = req.query as unknown as ListBranchesQuery;
  res.json({ data: await branchesService.listBranches(getTenant(req), query) });
};

export const getBranch: RequestHandler = async (req, res) => {
  res.json({ data: await branchesService.getBranch(getTenant(req), branchIdOf(req)) });
};

export const createBranch: RequestHandler = async (req, res) => {
  const data = await branchesService.createBranch(getTenant(req), req.body as CreateBranchBody);
  res.status(201).json({ data });
};

export const updateBranch: RequestHandler = async (req, res) => {
  const data = await branchesService.updateBranch(
    getTenant(req),
    branchIdOf(req),
    req.body as UpdateBranchBody,
  );
  res.json({ data });
};
