import type { Request, RequestHandler } from 'express';
import { getTenant } from '../../middlewares/requireGymPermission.js';
import * as subscriptionsService from './subscriptions.service.js';
import type {
  CancelBody,
  FreezeBody,
  ListSubscriptionsQuery,
  SellSubscriptionBody,
} from './subscriptions.validation.js';

// Path ids have been validated as UUIDs by the routes' params schemas.
const param = (req: Request, name: string) => req.params[name] as string;

export const listMemberSubscriptions: RequestHandler = async (req, res) => {
  const query = req.query as unknown as ListSubscriptionsQuery;
  res.json(
    await subscriptionsService.listMemberSubscriptions(
      getTenant(req),
      param(req, 'memberId'),
      query,
    ),
  );
};

export const sellSubscription: RequestHandler = async (req, res) => {
  const data = await subscriptionsService.sellSubscription(
    getTenant(req),
    param(req, 'memberId'),
    req.body as SellSubscriptionBody,
  );
  res.status(201).json({ data });
};

export const getSubscription: RequestHandler = async (req, res) => {
  res.json({
    data: await subscriptionsService.getSubscription(getTenant(req), param(req, 'subscriptionId')),
  });
};

export const freezeSubscription: RequestHandler = async (req, res) => {
  const data = await subscriptionsService.freezeSubscription(
    getTenant(req),
    param(req, 'subscriptionId'),
    req.body as FreezeBody,
  );
  res.status(201).json({ data });
};

export const endFreeze: RequestHandler = async (req, res) => {
  const data = await subscriptionsService.endFreeze(
    getTenant(req),
    param(req, 'subscriptionId'),
    param(req, 'freezeId'),
  );
  res.json({ data });
};

export const cancelSubscription: RequestHandler = async (req, res) => {
  const data = await subscriptionsService.cancelSubscription(
    getTenant(req),
    param(req, 'subscriptionId'),
    req.body as CancelBody,
  );
  res.json({ data });
};
