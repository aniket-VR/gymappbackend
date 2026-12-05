import type { Request, RequestHandler } from 'express';
import { getTenant } from '../../middlewares/requireGymPermission.js';
import * as membersService from './members.service.js';
import type {
  AssignTrainerBody,
  CreateMemberBody,
  ListMembersQuery,
  UpdateMemberBody,
} from './members.validation.js';

// `memberId` has been validated as a UUID by the route's params schema.
const memberIdOf = (req: Request) => req.params['memberId'] as string;

export const listMembers: RequestHandler = async (req, res) => {
  const query = req.query as unknown as ListMembersQuery;
  res.json(await membersService.listMembers(getTenant(req), query));
};

export const getMember: RequestHandler = async (req, res) => {
  res.json({ data: await membersService.getMember(getTenant(req), memberIdOf(req)) });
};

export const createMember: RequestHandler = async (req, res) => {
  const data = await membersService.createMember(getTenant(req), req.body as CreateMemberBody);
  res.status(201).json({ data });
};

export const updateMember: RequestHandler = async (req, res) => {
  const data = await membersService.updateMember(
    getTenant(req),
    memberIdOf(req),
    req.body as UpdateMemberBody,
  );
  res.json({ data });
};

export const linkAccount: RequestHandler = async (req, res) => {
  res.json({ data: await membersService.linkAccount(getTenant(req), memberIdOf(req)) });
};

export const unlinkAccount: RequestHandler = async (req, res) => {
  res.json({ data: await membersService.unlinkAccount(getTenant(req), memberIdOf(req)) });
};

export const setAssignedTrainer: RequestHandler = async (req, res) => {
  const data = await membersService.setAssignedTrainer(
    getTenant(req),
    memberIdOf(req),
    req.body as AssignTrainerBody,
  );
  res.json({ data });
};
