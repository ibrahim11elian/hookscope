import {
  STREAM_EVENTS,
  replayRequestedEventSchema,
  requestCapturedEventSchema,
  type ReplayRequestedEvent,
  type RequestCapturedEvent,
} from '@hookscope/shared';
import { z } from 'zod';

/**
 * Internal event envelope.
 *
 * Deliberately carries a summary, never a body. Two reasons: the PostgreSQL `NOTIFY` payload is capped
 * at 8000 bytes, and a burst of megabyte webhooks must not be multiplied across every connected
 * subscriber's socket buffer. Clients fetch full detail over REST when a user opens a request.
 */
export const inboxEventSchema = z.discriminatedUnion('name', [
  z.object({
    name: z.literal(STREAM_EVENTS.requestCaptured),
    inboxId: z.string(),
    /** Decimal string of the captured request's `seq`; becomes the SSE event id. */
    seq: z.string().regex(/^\d{1,19}$/),
    data: requestCapturedEventSchema,
  }),
  z.object({
    name: z.literal(STREAM_EVENTS.replayRequested),
    inboxId: z.string(),
    /** No sequence: a replay request is not a point in the capture stream, so it is not resumable. */
    seq: z.null(),
    data: replayRequestedEventSchema,
  }),
]);

export type InboxEvent = z.infer<typeof inboxEventSchema>;

export type EventListener = (event: InboxEvent) => void;

export function requestCapturedEvent(data: RequestCapturedEvent): InboxEvent {
  return {
    name: STREAM_EVENTS.requestCaptured,
    inboxId: data.inboxId,
    seq: data.seq,
    data,
  };
}

export function replayRequestedEvent(data: ReplayRequestedEvent): InboxEvent {
  return {
    name: STREAM_EVENTS.replayRequested,
    inboxId: data.inboxId,
    seq: null,
    data,
  };
}
