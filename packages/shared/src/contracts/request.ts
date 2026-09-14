import { z } from 'zod';

import { CAPTURE_METHODS, LIMITS } from '../constants.js';
import {
  cursorSchema,
  headerMapSchema,
  idSchema,
  isoDateTimeSchema,
  paginationQuerySchema,
  queryMapSchema,
  seqSchema,
} from './common.js';
import { replayAttemptSchema } from './replay.js';

export const captureMethodSchema = z.enum(CAPTURE_METHODS);

/**
 * Body representation. The server stores raw bytes; on read it decides how the client can consume
 * them. Textual content types come back as text plus a JSON-parse verdict so the dashboard can
 * pretty-print or show the parse error; anything else comes back base64 so binary payloads survive
 * the JSON round trip intact.
 */
export const jsonVerdictSchema = z.discriminatedUnion('valid', [
  z.object({ valid: z.literal(true) }),
  z.object({ valid: z.literal(false), error: z.string() }),
]);

export const capturedBodySchema = z.discriminatedUnion('encoding', [
  z.object({ encoding: z.literal('empty'), size: z.literal(0) }),
  z.object({
    encoding: z.literal('utf8'),
    size: z.number().int().positive(),
    text: z.string(),
    json: jsonVerdictSchema,
  }),
  z.object({
    encoding: z.literal('base64'),
    size: z.number().int().positive(),
    base64: z.string(),
  }),
]);

export const capturedRequestSummarySchema = z.object({
  id: idSchema,
  inboxId: idSchema,
  seq: seqSchema,
  method: captureMethodSchema,
  path: z.string().max(LIMITS.capturedPathMaxLength),
  bodySize: z.number().int().nonnegative(),
  contentType: z.string().nullable(),
  sourceIp: z.string(),
  receivedAt: isoDateTimeSchema,
  /** Server-side handling time for the capture, in milliseconds (Requirement 3.3). */
  durationMs: z.number().int().nonnegative(),
  replayCount: z.number().int().nonnegative(),
});

export const capturedRequestDetailSchema = capturedRequestSummarySchema.extend({
  query: queryMapSchema,
  headers: headerMapSchema,
  body: capturedBodySchema,
  replays: z.array(replayAttemptSchema),
});

export const listRequestsQuerySchema = paginationQuerySchema.extend({
  method: captureMethodSchema.optional(),
  /** Substring match against the captured path suffix. */
  path: z.string().max(LIMITS.capturedPathMaxLength).optional(),
  /** Free-text term matched against path and body text. */
  q: z.string().trim().min(1).max(LIMITS.searchTermMaxLength).optional(),
});

export const listRequestsResponseSchema = z.object({
  items: z.array(capturedRequestSummarySchema),
  /** Cursor to pass back for the next (older) page, or null when the end has been reached. */
  nextCursor: cursorSchema.nullable(),
  hasMore: z.boolean(),
});

export const captureAcknowledgementSchema = z.object({
  ok: z.literal(true),
  requestId: idSchema,
  seq: seqSchema,
  receivedAt: isoDateTimeSchema,
});

export type CapturedBodyDto = z.infer<typeof capturedBodySchema>;
export type CapturedRequestSummaryDto = z.infer<typeof capturedRequestSummarySchema>;
export type CapturedRequestDetailDto = z.infer<typeof capturedRequestDetailSchema>;
export type ListRequestsQuery = z.infer<typeof listRequestsQuerySchema>;
export type ListRequestsResponse = z.infer<typeof listRequestsResponseSchema>;
export type CaptureAcknowledgement = z.infer<typeof captureAcknowledgementSchema>;
