import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import { captureError } from '../config/sentry.js';
import { Prisma } from '../generated/prisma/client.js';
import type { ApiErrorResponse } from '../types/api.js';
import { AppError, type ErrorDetail } from '../utils/errors.js';

interface NormalizedError {
  statusCode: number;
  code: string;
  message: string;
  details?: ErrorDetail[];
}

/** Errors raised by body-parser / express.json() carry a `type` string and an HTTP status. */
function isBodyParserError(error: unknown): error is { type: string; status: number } {
  return (
    typeof error === 'object' &&
    error !== null &&
    'type' in error &&
    typeof error.type === 'string' &&
    'status' in error &&
    typeof error.status === 'number'
  );
}

/** PostgreSQL SQLSTATE behind a Prisma error raised through the pg driver adapter, if any. */
function postgresCodeOf(error: unknown): string | undefined {
  const read = (value: unknown, ...path: string[]): unknown =>
    path.reduce<unknown>(
      (node, key) =>
        typeof node === 'object' && node !== null
          ? (node as Record<string, unknown>)[key]
          : undefined,
      value,
    );
  const code =
    read(error, 'meta', 'driverAdapterError', 'cause', 'originalCode') ??
    read(error, 'cause', 'originalCode');
  return typeof code === 'string' ? code : undefined;
}

function normalize(error: unknown): NormalizedError {
  if (error instanceof AppError) {
    return {
      statusCode: error.statusCode,
      code: error.code,
      message: error.message,
      ...(error.details ? { details: error.details } : {}),
    };
  }

  if (error instanceof ZodError) {
    return {
      statusCode: 400,
      code: 'VALIDATION_ERROR',
      message: 'Request validation failed',
      details: error.issues.map((issue) => ({
        path: issue.path.map(String).join('.'),
        message: issue.message,
      })),
    };
  }

  // Safety net for constraint violations a service did not anticipate (for example two
  // concurrent registrations with the same email). The message never names columns or values.
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2002') {
      return {
        statusCode: 409,
        code: 'CONFLICT',
        message: 'A record with these details already exists',
      };
    }
    if (error.code === 'P2025') {
      return { statusCode: 404, code: 'NOT_FOUND', message: 'Resource not found' };
    }
  }
  // Exclusion constraints (e.g. overlapping subscriptions written concurrently).
  if (postgresCodeOf(error) === '23P01') {
    return {
      statusCode: 409,
      code: 'CONFLICT',
      message: 'This conflicts with an existing record',
    };
  }

  if (isBodyParserError(error)) {
    switch (error.type) {
      case 'entity.parse.failed':
        return { statusCode: 400, code: 'INVALID_JSON', message: 'Request body is not valid JSON' };
      case 'entity.too.large':
        return { statusCode: 413, code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large' };
      case 'charset.unsupported':
      case 'encoding.unsupported':
        return { statusCode: 415, code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Unsupported encoding' };
    }
  }

  return { statusCode: 500, code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' };
}

/**
 * Single place where every error becomes an HTTP response. Must be the LAST middleware.
 * Internal details (messages, stack traces) are logged but never sent to clients.
 */
export const errorHandler: ErrorRequestHandler = (error: unknown, req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }

  const normalized = normalize(error);
  // requestLogger always assigns a string id (see genReqId).
  const requestId = typeof req.id === 'string' ? req.id : 'unknown';

  if (normalized.statusCode >= 500) {
    // `req.log` is provided by requestLogger, which is always mounted first.
    req.log.error({ err: error, requestId }, 'Unhandled error while processing request');
    // Ids only: the route pattern (never the URL with its values) and the request id, so the
    // report can be matched with the log line.
    const route = (req.route as { path?: unknown } | undefined)?.path;
    captureError(error, {
      requestId,
      method: req.method,
      route: typeof route === 'string' ? route : undefined,
    });
  }

  const body: ApiErrorResponse = {
    error: {
      code: normalized.code,
      message: normalized.message,
      ...(normalized.details ? { details: normalized.details } : {}),
      requestId,
    },
  };

  res.status(normalized.statusCode).json(body);
};
