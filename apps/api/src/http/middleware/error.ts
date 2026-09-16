import { AppError, ERROR_CODES, isAppError, type ErrorDetail } from '@hookscope/shared';
import { Prisma } from '@prisma/client';
import type { ErrorRequestHandler, NextFunction, Request, RequestHandler, Response } from 'express';
import { ZodError } from 'zod';

/** Anything that reaches the client goes through one envelope, so clients need only one parser. */

export function notFoundHandler(): RequestHandler {
  return function notFound(req: Request, _res: Response, next: NextFunction): void {
    next(AppError.notFound(`No route matches ${req.method} ${req.path}.`));
  };
}

function detailsFromZod(error: ZodError): ErrorDetail[] {
  return error.issues.map((issue) => ({
    ...(issue.path.length > 0 ? { path: issue.path.join('.') } : {}),
    message: issue.message,
  }));
}

/**
 * Express 5 forwards rejected promises from async handlers here automatically, so handlers do not
 * need their own try/catch.
 */
function toAppError(error: unknown): AppError {
  if (isAppError(error)) return error;

  if (error instanceof ZodError) {
    return AppError.validationFailed('Request validation failed.', detailsFromZod(error));
  }

  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    switch (error.code) {
      case 'P2025':
        return AppError.notFound('The requested record no longer exists.');
      case 'P2002':
        return AppError.conflict('That value is already taken.');
      case 'P2003':
        return AppError.validationFailed('A referenced record does not exist.');
      default:
        return AppError.internal(`Prisma error ${error.code}: ${error.message}`, error);
    }
  }

  if (error instanceof Prisma.PrismaClientInitializationError) {
    return AppError.serviceUnavailable('The database is unavailable.', error);
  }

  // `express.json` rejects malformed bodies and oversized payloads with an http-errors instance
  // carrying a numeric status; translating it keeps body parsing inside the same envelope.
  if (isHttpError(error)) {
    return error.status === 413
      ? AppError.payloadTooLarge('Request body is larger than the configured limit.')
      : AppError.validationFailed(
          error.type === 'entity.parse.failed'
            ? 'Request body is not valid JSON.'
            : 'Request body could not be read.',
        );
  }

  return AppError.internal(
    error instanceof Error ? error.message : 'Unhandled non-error thrown.',
    error,
  );
}

interface HttpError extends Error {
  readonly status: number;
  readonly type?: string;
}

function isHttpError(error: unknown): error is HttpError {
  return (
    error instanceof Error &&
    'status' in error &&
    typeof (error as { status: unknown }).status === 'number' &&
    'expose' in error
  );
}

export function errorHandler(): ErrorRequestHandler {
  return function handleError(
    error: unknown,
    req: Request,
    res: Response,
    next: NextFunction,
  ): void {
    // Headers already sent means a streaming response (SSE) failed midway; there is no envelope to
    // send, so hand it back to Express to destroy the socket.
    if (res.headersSent) {
      next(error);
      return;
    }

    const appError = toAppError(error);

    if (appError.code === ERROR_CODES.INTERNAL || appError.httpStatus >= 500) {
      req.log.error({ err: appError, code: appError.code }, 'unhandled request failure');
    } else {
      req.log.debug({ code: appError.code, message: appError.message }, 'request rejected');
    }

    if (appError.retryAfterSeconds !== undefined) {
      res.setHeader('retry-after', String(appError.retryAfterSeconds));
    }
    if (appError.code === ERROR_CODES.UNAUTHORIZED) {
      res.setHeader('www-authenticate', 'Bearer realm="hookscope"');
    }

    res.status(appError.httpStatus).json(appError.toEnvelope(req.id));
  };
}
