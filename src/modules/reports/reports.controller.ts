import type { Request, RequestHandler, Response } from 'express';
import { getTenant } from '../../middlewares/requireGymPermission.js';
import { type CsvColumn, toCsv } from '../../utils/csv.js';
import * as service from './reports.service.js';
import {
  attendanceCsv,
  collectionsCsv,
  gstCsv,
  inactiveMembersCsv,
  membershipsCsv,
  plansCsv,
  profitCsv,
  trainersCsv,
} from './reports.types.js';
import type {
  DashboardQuery,
  InactiveMembersQuery,
  MembershipsQuery,
  PeriodReportQuery,
  RangeReportQuery,
} from './reports.validation.js';

// Query objects have been parsed (defaults applied) by the routes' validate() middleware.
const queryOf = <T>(req: Request) => req.query as unknown as T;

/** Sends rows as a CSV download named after the report and its dates (built from our own values). */
function sendCsv<T>(
  res: Response,
  name: string,
  dates: string,
  columns: readonly CsvColumn<T>[],
  rows: readonly T[],
): void {
  res
    .status(200)
    .type('text/csv; charset=utf-8')
    .attachment(`${name}-${dates}.csv`)
    .send(toCsv(columns, rows));
}

const span = (meta: { from: string; to: string }) => `${meta.from}-to-${meta.to}`;

export const getDashboard: RequestHandler = async (req, res) => {
  res.json(await service.getDashboard(getTenant(req), queryOf<DashboardQuery>(req)));
};

export const getCollections: RequestHandler = async (req, res) => {
  const query = queryOf<PeriodReportQuery>(req);
  const report = await service.getCollections(getTenant(req), query);
  if (query.format === 'csv') {
    sendCsv(res, 'collections', span(report.meta), collectionsCsv, report.data.periods);
    return;
  }
  res.json(report);
};

export const getProfitAndLoss: RequestHandler = async (req, res) => {
  const query = queryOf<PeriodReportQuery>(req);
  const report = await service.getProfitAndLoss(getTenant(req), query);
  if (query.format === 'csv') {
    sendCsv(res, 'profit-and-loss', span(report.meta), profitCsv, report.data.periods);
    return;
  }
  res.json(report);
};

export const getGst: RequestHandler = async (req, res) => {
  const query = queryOf<RangeReportQuery>(req);
  const report = await service.getGst(getTenant(req), query);
  if (query.format === 'csv') {
    sendCsv(res, 'gst', span(report.meta), gstCsv, report.data.lines);
    return;
  }
  res.json(report);
};

export const getMemberships: RequestHandler = async (req, res) => {
  const query = queryOf<MembershipsQuery>(req);
  const report = await service.getMemberships(getTenant(req), query);
  if (query.format === 'csv') {
    sendCsv(res, 'memberships', span(report.meta), membershipsCsv, report.data.periods);
    return;
  }
  res.json(report);
};

export const getPlans: RequestHandler = async (req, res) => {
  const query = queryOf<RangeReportQuery>(req);
  const report = await service.getPlans(getTenant(req), query);
  if (query.format === 'csv') {
    sendCsv(res, 'plans', span(report.meta), plansCsv, service.planCsvRows(report.data));
    return;
  }
  res.json(report);
};

export const getAttendance: RequestHandler = async (req, res) => {
  const query = queryOf<PeriodReportQuery>(req);
  const report = await service.getAttendance(getTenant(req), query);
  if (query.format === 'csv') {
    sendCsv(res, 'attendance', span(report.meta), attendanceCsv, report.data.periods);
    return;
  }
  res.json(report);
};

export const getInactiveMembers: RequestHandler = async (req, res) => {
  const query = queryOf<InactiveMembersQuery>(req);
  const csv = query.format === 'csv';
  const report = await service.getInactiveMembers(getTenant(req), query, csv);
  if (csv) {
    // The total tells the caller when the download was cut at MAX_CSV_ROWS.
    res.set('X-Total-Count', String(report.meta.total));
    sendCsv(res, 'inactive-members', report.meta.today, inactiveMembersCsv, report.data);
    return;
  }
  res.json(report);
};

export const getTrainers: RequestHandler = async (req, res) => {
  const query = queryOf<RangeReportQuery>(req);
  const report = await service.getTrainers(getTenant(req), query);
  if (query.format === 'csv') {
    sendCsv(res, 'trainers', span(report.meta), trainersCsv, report.data);
    return;
  }
  res.json(report);
};
