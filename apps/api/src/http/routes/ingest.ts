import {
  AppError,
  CAPTURE_METHODS,
  INGEST_BASE_PATH,
  LIMITS,
  captureAcknowledgementSchema,
  type CaptureMethod,
  type HeaderMap,
  type QueryMap,
} from '@hookscope/shared';
import express, { Router, type Request, type Response } from 'express';

import type { Config } from '../../config/env.js';
import type { CaptureService } from '../../services/captureService.js';
import type { InboxService } from '../../services/inboxService.js';
import { rateLimit, TokenBucketRateLimiter } from '../rateLimit.js';
import { sendJson } from '../respond.js';

export interface IngestRouterDependencies {
  readonly config: Pick<Config, 'MAX_BODY_BYTES' | 'CAPTURE_RATE_PER_MIN' | 'INBOX_MAX_REQUESTS'>;
  readonly inboxService: InboxService;
  readonly captureService: CaptureService;
}

const ACCEPTED_METHODS = new Set<string>(CAPTURE_METHODS);

function isCaptureMethod(method: string): method is CaptureMethod {
  return ACCEPTED_METHODS.has(method);
}

/**
 * The path suffix a provider appended after the ingest key, so `/i/{key}/github/push` is stored as
 * `/github/push` and a single inbox can distinguish several sources.
 *
 * Derived from `originalUrl` rather than a wildcard route parameter, because that leaves no ambiguity
 * about how segments were split or decoded.
 */
export function capturedPathSuffix(originalUrl: string, ingestKey: string): string {
  const pathOnly = originalUrl.split('?')[0] ?? '';
  const prefix = `${INGEST_BASE_PATH}/${ingestKey}`;
  const suffix = pathOnly.startsWith(prefix) ? pathOnly.slice(prefix.length) : '';

  // The column is bounded; a longer path is truncated rather than failing the capture, since losing a
  // very long suffix is much less bad than losing the payload.
  return (suffix.length > 0 ? suffix : '/').slice(0, LIMITS.capturedPathMaxLength);
}

/**
 * Reads the ingest key straight out of the URL.
 *
 * Needed because the rate limiter runs before route matching — `req.params` is empty in
 * router-level middleware — and limiting has to happen before the body is buffered, or a flood of
 * megabyte payloads is read into memory before being refused.
 */
export function ingestKeyFromUrl(originalUrl: string): string | null {
  const pathOnly = originalUrl.split('?')[0] ?? '';
  if (!pathOnly.startsWith(`${INGEST_BASE_PATH}/`)) return null;

  const segment = pathOnly.slice(INGEST_BASE_PATH.length + 1).split('/')[0] ?? '';
  if (segment.length === 0) return null;

  try {
    return decodeURIComponent(segment);
  } catch {
    // A malformed escape cannot match any inbox; it still gets a bucket so it cannot be used to
    // bypass the limit.
    return segment;
  }
}

/**
 * Query parameters read straight from the raw query string.
 *
 * Express's default parser interprets bracket syntax (`a[b]=c`) into nested objects, which is not what
 * the provider sent. Capture is meant to be a faithful record, so the flat name → value(s) view is the
 * honest one.
 */
export function normalizeQuery(originalUrl: string): QueryMap {
  const separator = originalUrl.indexOf('?');
  if (separator === -1) return {};

  const params = new URLSearchParams(originalUrl.slice(separator + 1));
  const normalized: Record<string, string | [string, ...string[]]> = {};

  for (const key of new Set(params.keys())) {
    const values = params.getAll(key);
    const [first, ...rest] = values;
    if (first === undefined) continue;
    normalized[key] = rest.length === 0 ? first : [first, ...rest];
  }

  return normalized;
}

/** Node lower-cases header names already; this drops the undefined entries the type allows. */
export function normalizeHeaders(headers: Request['headers']): HeaderMap {
  const normalized: Record<string, string | [string, ...string[]]> = {};

  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined) continue;

    if (typeof value === 'string') {
      normalized[name] = value;
      continue;
    }

    const [first, ...rest] = value;
    if (first === undefined) continue;
    normalized[name] = rest.length === 0 ? first : [first, ...rest];
  }

  return normalized;
}

/**
 * `express.raw` yields `{}` rather than a Buffer when there was nothing to read, and an empty body is
 * stored as SQL NULL so "no body" and "zero-length body" are not confused.
 */
function rawBodyOf(value: unknown): Uint8Array | null {
  if (!Buffer.isBuffer(value) || value.length === 0) return null;
  return value;
}

/**
 * The capture surface. Deliberately unauthenticated: a webhook provider cannot present a bearer
 * token, so possession of the unguessable ingest key is the only credential available. That key grants
 * write-only capability — it cannot read, replay, or delete — and the compensating controls are the
 * body cap, the per-inbox rate limit, the stored-request cap, and the retention TTL.
 */
export function createIngestRouter(deps: IngestRouterDependencies): Router {
  const router = Router();
  const { config, inboxService, captureService } = deps;

  const captureLimiter = new TokenBucketRateLimiter({
    limit: config.CAPTURE_RATE_PER_MIN,
    windowMs: 60_000,
  });

  // Rate limiting comes first, and reads the key from the URL rather than from `req.params`, which is
  // not populated in router-level middleware. Ordering it ahead of the body parser means a flood is
  // refused before a megabyte payload is buffered, and ahead of any database work.
  router.use(
    rateLimit({
      limiter: captureLimiter,
      keyFor: (req) => ingestKeyFromUrl(req.originalUrl),
      message: 'This inbox is receiving requests too quickly.',
    }),
  );

  // `type: () => true` rather than '*/*' so a request with no Content-Type header is still read. Many
  // webhook senders omit it, and matching on the header would silently discard those bodies.
  router.use(
    express.raw({
      type: () => true,
      limit: config.MAX_BODY_BYTES,
    }),
  );

  async function handleCapture(req: Request, res: Response): Promise<void> {
    if (!isCaptureMethod(req.method)) {
      throw AppError.methodNotAllowed(`${req.method} is not accepted on a capture URL.`);
    }

    const rawKey: unknown = req.params.ingestKey;
    const ingestKey = typeof rawKey === 'string' ? rawKey : '';

    const inbox = await inboxService.findLiveByIngestKey(ingestKey);
    if (inbox === null) {
      throw AppError.notFound('No live inbox matches this capture URL.');
    }

    const contentType = req.headers['content-type'];

    // Measured from the start of the request to just before persistence, so it reports the parsing and
    // lookup cost rather than the database write, which the ack does not wait on the client for.
    const durationMs = Math.max(
      0,
      Math.round(Number(process.hrtime.bigint() - req.startedAt) / 1_000_000),
    );

    const result = await captureService.capture({
      inbox,
      method: req.method,
      path: capturedPathSuffix(req.originalUrl, ingestKey),
      query: normalizeQuery(req.originalUrl),
      headers: normalizeHeaders(req.headers),
      body: rawBodyOf(req.body),
      contentType: contentType === undefined ? null : contentType.slice(0, 255),
      sourceIp: (req.ip ?? 'unknown').slice(0, 45),
      durationMs,
    });

    req.log.info(
      {
        inboxId: inbox.id,
        // Deliberately not `requestId`: the child logger already binds that to the HTTP correlation
        // id, and reusing the name emits a duplicate JSON key.
        capturedRequestId: result.id,
        seq: result.seq.toString(),
        bodySize: rawBodyOf(req.body)?.length ?? 0,
        evicted: result.evicted,
      },
      'webhook captured',
    );

    sendJson(res, 200, captureAcknowledgementSchema, {
      ok: true,
      requestId: result.id,
      // bigint does not survive JSON, so the sequence crosses the wire as a decimal string.
      seq: result.seq.toString(),
      receivedAt: result.receivedAt.toISOString(),
    });
  }

  router.all('/:ingestKey', handleCapture);
  router.all('/:ingestKey/*suffix', handleCapture);

  return router;
}
