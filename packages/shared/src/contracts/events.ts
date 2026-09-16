import { z } from 'zod';

import { idSchema, isoDateTimeSchema, seqSchema } from './common.js';
import { captureMethodSchema } from './request.js';

/**
 * SSE event names. The stream carries notifications and summaries only — never bodies — so that a
 * burst of large payloads cannot inflate server memory or client bandwidth (Requirement 5.7).
 * Clients fetch full detail over REST when the user opens a request.
 */
export const STREAM_EVENTS = {
  requestCaptured: 'request.captured',
  replayRequested: 'replay.requested',
  ready: 'ready',
} as const;

export type StreamEventName = (typeof STREAM_EVENTS)[keyof typeof STREAM_EVENTS];

export const requestCapturedEventSchema = z.object({
  inboxId: idSchema,
  requestId: idSchema,
  seq: seqSchema,
  method: captureMethodSchema,
  path: z.string(),
  bodySize: z.number().int().nonnegative(),
  contentType: z.string().nullable(),
  sourceIp: z.string(),
  receivedAt: isoDateTimeSchema,
  durationMs: z.number().int().nonnegative(),
  replayCount: z.number().int().nonnegative(),
});

export const replayRequestedEventSchema = z.object({
  inboxId: idSchema,
  sessionId: idSchema,
  requestId: idSchema,
  replayAttemptId: idSchema,
  target: z.string(),
});

/** Emitted once when a stream is established, so clients can distinguish connected from idle. */
export const readyEventSchema = z.object({
  inboxId: idSchema,
  /** Highest `seq` known at connect time, or "0" for an empty inbox. */
  latestSeq: seqSchema,
});

export type RequestCapturedEvent = z.infer<typeof requestCapturedEventSchema>;
export type ReplayRequestedEvent = z.infer<typeof replayRequestedEventSchema>;
export type ReadyEvent = z.infer<typeof readyEventSchema>;
