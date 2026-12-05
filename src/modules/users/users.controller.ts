import type { RequestHandler } from 'express';
import { getAuth } from '../../middlewares/authenticate.js';
import type { ApiSuccessResponse } from '../../types/api.js';
import * as usersService from './users.service.js';
import type { PublicUser } from './users.types.js';
import type { UpdateMeBody } from './users.validation.js';

export const getMe: RequestHandler = async (req, res) => {
  const body: ApiSuccessResponse<PublicUser> = {
    data: await usersService.getMe(getAuth(req).userId),
  };
  res.json(body);
};

export const updateMe: RequestHandler = async (req, res) => {
  const body: ApiSuccessResponse<PublicUser> = {
    data: await usersService.updateMe(getAuth(req).userId, req.body as UpdateMeBody),
  };
  res.json(body);
};
