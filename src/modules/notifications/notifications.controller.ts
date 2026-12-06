import type { RequestHandler } from 'express';
import { getAuth } from '../../middlewares/authenticate.js';
import { getTenant } from '../../middlewares/requireGymPermission.js';
import * as service from './notifications.service.js';
import type {
  GymNotificationsQuery,
  MyNotificationsQuery,
  PreferencesBody,
  RegisterDeviceBody,
  UnregisterDeviceBody,
  UpdateSettingsBody,
} from './notifications.validation.js';

export const getSettings: RequestHandler = async (req, res) => {
  res.json({ data: await service.getSettings(getTenant(req)) });
};

export const updateSettings: RequestHandler = async (req, res) => {
  const data = await service.updateSettings(getTenant(req), req.body as UpdateSettingsBody);
  res.json({ data });
};

export const listGymNotifications: RequestHandler = async (req, res) => {
  const query = req.query as unknown as GymNotificationsQuery;
  res.json(await service.listGymNotifications(getTenant(req), query));
};

export const listMyNotifications: RequestHandler = async (req, res) => {
  const query = req.query as unknown as MyNotificationsQuery;
  res.json(await service.listMyNotifications(getAuth(req).userId, query));
};

export const markRead: RequestHandler = async (req, res) => {
  // `notificationId` has been validated as a UUID by the route's params schema.
  const id = req.params['notificationId'] as string;
  res.json({ data: await service.markRead(getAuth(req).userId, id) });
};

export const markAllRead: RequestHandler = async (req, res) => {
  res.json({ data: await service.markAllRead(getAuth(req).userId) });
};

export const getPreferences: RequestHandler = async (req, res) => {
  res.json({ data: await service.getPreferences(getAuth(req).userId) });
};

export const updatePreferences: RequestHandler = async (req, res) => {
  const data = await service.updatePreferences(getAuth(req).userId, req.body as PreferencesBody);
  res.json({ data });
};

export const registerDevice: RequestHandler = async (req, res) => {
  await service.registerDevice(getAuth(req).userId, req.body as RegisterDeviceBody);
  res.status(204).end();
};

export const unregisterDevice: RequestHandler = async (req, res) => {
  await service.unregisterDevice(getAuth(req).userId, req.body as UnregisterDeviceBody);
  res.status(204).end();
};
