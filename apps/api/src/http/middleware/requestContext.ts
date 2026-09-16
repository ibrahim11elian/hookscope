import { randomUUID } from 'node:crypto';

import type { NextFunction, Request, RequestHandler, Response } from 'express';

import type { Logger } from '../../observability/logger.js';
import type { Metrics } from '../../observability/metrics.js';

export const REQUEST_ID_HEADER = 'x-request-id';

/**
 * A caller-supplied correlation id is echoed back so a trace can be followed across services, but it
 * is only accepted when it is short and made of safe characters. An unvalidated id would be written
 * into every log line for this request — a log-injection and log-bloat vector.
 */
const SAFE_REQUEST_ID = /^[A-Za-z0-9._-]{1,128}$/;

export function resolveRequestId(header: string | string[] | undefined): string {
  const candidate = Array.isArray(header) ? header[0] : header;
  return candidate !== undefined && SAFE_REQUEST_ID.test(candidate) ? candidate : randomUUID();
}

/**
 * The matched route pattern when Express resolved one, otherwise the raw path. Logging the pattern
 * rather than the concrete path keeps high-cardinality identifiers out of log aggregation, so
 * `/api/v1/requests/:id` stays one series instead of one per request id. Express types `req.route`
 * loosely, hence the explicit narrowing.
 */
function routeLabel(req: Request): string {
  const route: unknown = req.route;

  if (typeof route === 'object' && route !== null && 'path' in route) {
    const { path } = route;
    if (typeof path === 'string') return path;
  }

  return req.path;
}

/**
 * Assigns the correlation id and a request-scoped logger, then logs one line per completed request.
 *
 * Logging happens on the response's `finish` event rather than by wrapping `res.end`, so it records
 * what the client actually received, including responses produced by the error middleware.
 */
export function requestContext(logger: Logger, metrics?: Metrics): RequestHandler {
  return function requestContextMiddleware(req: Request, res: Response, next: NextFunction): void {
    req.id = resolveRequestId(req.headers[REQUEST_ID_HEADER]);
    req.startedAt = process.hrtime.bigint();
    req.log = logger.child({ requestId: req.id });

    res.setHeader(REQUEST_ID_HEADER, req.id);

    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - req.startedAt) / 1_000_000;

      const details = {
        method: req.method,
        route: routeLabel(req),
        status: res.statusCode,
        durationMs: Math.round(durationMs * 100) / 100,
        ip: req.ip,
        contentLength: res.getHeader('content-length'),
      };
      metrics?.recordHttp(req.method, details.route, res.statusCode, details.durationMs);

      if (res.statusCode >= 500) {
        req.log.error(details, 'request failed');
      } else if (res.statusCode >= 400) {
        req.log.warn(details, 'request rejected');
      } else {
        req.log.info(details, 'request completed');
      }
    });

    next();
  };
}
