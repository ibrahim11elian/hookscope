import { AppError, MAX_SEQ, STREAM_EVENTS } from '@hookscope/shared';
import { Router, type Request, type Response } from 'express';

import type { Config } from '../../config/env.js';
import type { EventHub } from '../../events/hub.js';
import { requestCapturedEvent, type InboxEvent } from '../../events/types.js';
import type { InboxService } from '../../services/inboxService.js';
import type { RequestQueryService } from '../../services/requestQueryService.js';
import { requireInbox } from '../middleware/auth.js';
import { SseStream, type SseRegistry } from '../sse.js';

export interface StreamRouterDependencies {
  readonly config: Pick<
    Config,
    'SSE_HEARTBEAT_MS' | 'SSE_BACKLOG_LIMIT' | 'SSE_MAX_STREAMS_PER_INBOX' | 'SSE_MAX_STREAMS_TOTAL'
  >;
  readonly hub: EventHub;
  readonly inboxService: InboxService;
  readonly queryService: RequestQueryService;
  readonly registry: SseRegistry;
}

const LAST_EVENT_ID_HEADER = 'last-event-id';

/**
 * Reads the resume position.
 *
 * The header is what a client sends on reconnect; the query parameter is a convenience for tools that
 * cannot set headers. Anything unparseable is treated as "no resume position" rather than an error —
 * the worst case is that the client sees the live tail and refetches the list, which is exactly what a
 * fresh connection does.
 */
export function resolveLastEventId(req: Request): bigint | null {
  const header = req.headers[LAST_EVENT_ID_HEADER];
  const fromHeader = Array.isArray(header) ? header[0] : header;
  const rawQuery: unknown = req.query.lastEventId;
  const candidate = fromHeader ?? (typeof rawQuery === 'string' ? rawQuery : undefined);

  if (candidate === undefined || !/^\d{1,19}$/.test(candidate)) return null;

  try {
    const seq = BigInt(candidate);
    return seq <= MAX_SEQ ? seq : null;
  } catch {
    return null;
  }
}

export function createStreamRouter(deps: StreamRouterDependencies): Router {
  // Logging is per-request through `req.log`, which carries the correlation id.
  const { config, hub, inboxService, queryService, registry } = deps;

  const router = Router();

  router.get(
    '/inboxes/:id/stream',
    requireInbox(inboxService),
    async (req: Request, res: Response) => {
      const inboxId = req.inbox.id;
      const resumeFrom = resolveLastEventId(req);

      if (
        hub.countFor(inboxId) >= config.SSE_MAX_STREAMS_PER_INBOX ||
        registry.size >= config.SSE_MAX_STREAMS_TOTAL
      ) {
        throw AppError.rateLimited('Too many live streams are open. Try again shortly.', 5);
      }

      const stream = new SseStream({
        res,
        heartbeatMs: config.SSE_HEARTBEAT_MS,
        // Reconnect hint for the client. Deliberately short: this stream is the whole point of the
        // product, so a brief gap matters more than saving a reconnect.
        retryMs: 2000,
        logger: req.log,
      });

      stream.start();
      registry.add(stream);

      let lastSentSeq = resumeFrom ?? 0n;
      let buffering = true;
      const pending: InboxEvent[] = [];

      const emit = (event: InboxEvent): void => {
        // Drops anything the client has already seen, which is what makes replaying a backlog and
        // then flushing the live buffer safe: an overlapping event is skipped rather than duplicated.
        if (event.seq !== null) {
          const seq = BigInt(event.seq);
          if (seq <= lastSentSeq) return;
          lastSentSeq = seq;
          stream.send(event.name, event.data, event.seq);
          return;
        }

        stream.send(event.name, event.data);
      };

      // Subscribed BEFORE the backlog is read, with live events buffered until the replay finishes.
      // Reading first and subscribing after would leave a window in which a capture is neither in the
      // backlog nor delivered live, and the client would silently miss it.
      const unsubscribe = hub.subscribe(inboxId, (event) => {
        if (buffering) {
          pending.push(event);
          return;
        }
        emit(event);
      });

      stream.onClose(() => {
        unsubscribe();
        req.log.debug({ inboxId }, 'sse stream closed');
      });

      try {
        const latestSeq = await queryService.latestSeq(inboxId);

        stream.send(STREAM_EVENTS.ready, {
          inboxId,
          latestSeq: latestSeq.toString(),
        });

        if (resumeFrom !== null) {
          const backlog = await queryService.backlogAfter(
            inboxId,
            resumeFrom,
            config.SSE_BACKLOG_LIMIT,
          );

          for (const event of backlog) {
            emit(requestCapturedEvent(event));
          }

          if (backlog.length === config.SSE_BACKLOG_LIMIT) {
            // The client missed more than the backlog can carry, so it must refetch rather than
            // assume the stream is complete.
            stream.comment('backlog truncated');
            req.log.info(
              { inboxId, resumeFrom: resumeFrom.toString(), limit: config.SSE_BACKLOG_LIMIT },
              'sse backlog truncated',
            );
          }
        }
      } catch (error) {
        // Headers are already sent, so there is no envelope to return. The stream is closed and the
        // client will reconnect and try the backlog again.
        req.log.error({ err: error, inboxId }, 'sse backlog replay failed');
        stream.close();
        return;
      } finally {
        buffering = false;
      }

      for (const event of pending) emit(event);
      pending.length = 0;

      req.log.info(
        {
          inboxId,
          resumeFrom: resumeFrom?.toString() ?? null,
          subscribers: hub.countFor(inboxId),
        },
        'sse stream opened',
      );

      // The handler returns while the response stays open; teardown is driven by the close handlers.
    },
  );

  return router;
}
