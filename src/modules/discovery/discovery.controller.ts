import type { Request, RequestHandler } from 'express';
import { getAuth } from '../../middlewares/authenticate.js';
import { getTenant } from '../../middlewares/requireGymPermission.js';
import { ForbiddenError } from '../../utils/errors.js';
import * as leads from '../leads/leads.service.js';
import * as discovery from './discovery.service.js';
import type {
  CreateEnquiryBody,
  SaveListingBody,
  SearchListingsQuery,
} from './discovery.validation.js';
import * as listings from './listings.service.js';

// Query and body objects have been parsed (defaults applied) by the routes' validate() middleware.
const queryOf = <T>(req: Request) => req.query as unknown as T;
const param = (req: Request, name: string) => req.params[name] as string;

// ----- Public (/discover) ----------------------------------------------------------------------

export const searchListings: RequestHandler = async (req, res) => {
  res.json(await discovery.searchListings(queryOf<SearchListingsQuery>(req)));
};

export const getListing: RequestHandler = async (req, res) => {
  res.json({ data: await discovery.getListing(param(req, 'slug')) });
};

export const listCities: RequestHandler = async (_req, res) => {
  res.json({ data: await discovery.listCities() });
};

export const createEnquiry: RequestHandler = async (req, res) => {
  const auth = getAuth(req);
  if (!auth.emailVerified) {
    throw new ForbiddenError(
      'Verify your email address before sending an enquiry',
      'EMAIL_NOT_VERIFIED',
    );
  }
  const data = await leads.createEnquiry(
    auth.userId,
    param(req, 'slug'),
    req.body as CreateEnquiryBody,
  );
  res.status(201).json({ data });
};

// ----- Gym side (/gyms/:gymId/branches/:branchId/listing) --------------------------------------

export const getBranchListing: RequestHandler = async (req, res) => {
  res.json({ data: await listings.getListing(getTenant(req), param(req, 'branchId')) });
};

export const saveBranchListing: RequestHandler = async (req, res) => {
  const data = await listings.saveListing(
    getTenant(req),
    param(req, 'branchId'),
    req.body as SaveListingBody,
  );
  res.json({ data });
};

export const publishBranchListing: RequestHandler = async (req, res) => {
  res.json({ data: await listings.publishListing(getTenant(req), param(req, 'branchId')) });
};

export const unpublishBranchListing: RequestHandler = async (req, res) => {
  res.json({ data: await listings.unpublishListing(getTenant(req), param(req, 'branchId')) });
};
