import type { Request, RequestHandler } from 'express';
import { getTenant } from '../../middlewares/requireGymPermission.js';
import type { CancelBody } from '../subscriptions/subscriptions.validation.js';
import * as service from './pt-credits.service.js';
import type {
  ListCreditsQuery,
  LogSessionBody,
  SellPtPackageBody,
  TrainerBody,
  VoidSessionBody,
} from './pt-credits.validation.js';

// Path ids have been validated as UUIDs by the routes' params schemas.
const param = (req: Request, name: string) => req.params[name] as string;

export const listMemberCredits: RequestHandler = async (req, res) => {
  res.json(
    await service.listMemberCredits(
      getTenant(req),
      param(req, 'memberId'),
      req.query as unknown as ListCreditsQuery,
    ),
  );
};

export const sellPtPackage: RequestHandler = async (req, res) => {
  const data = await service.sellPtPackage(
    getTenant(req),
    param(req, 'memberId'),
    req.body as SellPtPackageBody,
  );
  res.status(201).json({ data });
};

export const activatePlanSessions: RequestHandler = async (req, res) => {
  const data = await service.activatePlanSessions(
    getTenant(req),
    param(req, 'subscriptionId'),
    req.body as TrainerBody,
  );
  res.status(201).json({ data });
};

export const getCredit: RequestHandler = async (req, res) => {
  res.json({ data: await service.getCredit(getTenant(req), param(req, 'creditId')) });
};

export const changeTrainer: RequestHandler = async (req, res) => {
  const data = await service.changeTrainer(
    getTenant(req),
    param(req, 'creditId'),
    req.body as TrainerBody,
  );
  res.json({ data });
};

export const cancelCredit: RequestHandler = async (req, res) => {
  const data = await service.cancelCredit(
    getTenant(req),
    param(req, 'creditId'),
    req.body as CancelBody,
  );
  res.json({ data });
};

export const logSession: RequestHandler = async (req, res) => {
  const data = await service.logSession(
    getTenant(req),
    param(req, 'creditId'),
    req.body as LogSessionBody,
  );
  res.status(201).json({ data });
};

export const voidSession: RequestHandler = async (req, res) => {
  const data = await service.voidSession(
    getTenant(req),
    param(req, 'creditId'),
    param(req, 'sessionId'),
    req.body as VoidSessionBody,
  );
  res.json({ data });
};
