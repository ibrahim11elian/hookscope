import {
  AppError,
  STREAM_EVENTS,
  agentSessionSchema,
  agentStatusResponseSchema,
  agentStreamQuerySchema,
  createAgentSessionRequestSchema,
  reportDeliveryRequestSchema,
  reportDeliveryResponseSchema,
} from '@hookscope/shared';
import { Router, type Request, type Response } from 'express';

import type { Config } from '../../config/env.js';
import type { EventHub } from '../../events/hub.js';
import { requestCapturedEvent, type InboxEvent } from '../../events/types.js';
import type { AgentService } from '../../services/agentService.js';
import type { InboxService } from '../../services/inboxService.js';
import type { RequestQueryService } from '../../services/requestQueryService.js';
import { extractBearerToken, requireInbox } from '../middleware/auth.js';
import { sendJson } from '../respond.js';
import { SseStream, type SseRegistry } from '../sse.js';
import { resolveLastEventId } from './stream.js';

export interface AgentRouterDependencies {
  readonly config: Pick<
    Config,
    'SSE_HEARTBEAT_MS' | 'SSE_BACKLOG_LIMIT' | 'SSE_MAX_STREAMS_PER_INBOX' | 'SSE_MAX_STREAMS_TOTAL'
  >;
  readonly hub: EventHub;
  readonly registry: SseRegistry;
  readonly inboxService: InboxService;
  readonly queryService: RequestQueryService;
  readonly agentService: AgentService;
}

function accepts(event: InboxEvent, methods: readonly string[], sessionId: string): boolean {
  if (event.name === STREAM_EVENTS.replayRequested) return event.data.sessionId === sessionId;
  return methods.length === 0 || methods.includes(event.data.method);
}

export function createAgentRouter(deps: AgentRouterDependencies): Router {
  const router = Router();

  router.post('/agent/sessions', async (req: Request, res: Response) => {
    const input = createAgentSessionRequestSchema.parse(req.body);
    await deps.inboxService.authenticate(
      input.inboxId,
      extractBearerToken(req.headers.authorization),
    );
    const session = await deps.agentService.create(input);
    sendJson(res, 201, agentSessionSchema, session);
  });

  // Polled by the dashboard so Replay can name where it will deliver, and so the agent sheet can
  // tell the user when their agent has connected.
  router.get(
    '/inboxes/:id/agent',
    requireInbox(deps.inboxService),
    async (req: Request, res: Response) => {
      const agent = await deps.agentService.active(req.inbox.id);
      res.setHeader('cache-control', 'no-store');
      sendJson(res, 200, agentStatusResponseSchema, { agent });
    },
  );

  router.get('/agent/stream', async (req: Request, res: Response) => {
    const query = agentStreamQuerySchema.parse(req.query);
    const authenticated = await deps.agentService.authenticate(
      query.sessionId,
      extractBearerToken(req.headers.authorization),
    );
    const { session, inbox } = authenticated;
    if (
      deps.hub.countFor(inbox.id) >= deps.config.SSE_MAX_STREAMS_PER_INBOX ||
      deps.registry.size >= deps.config.SSE_MAX_STREAMS_TOTAL
    ) {
      throw AppError.rateLimited('Too many live streams are open. Try again shortly.', 5);
    }
    const resumeFrom = resolveLastEventId(req);
    const stream = new SseStream({
      res,
      heartbeatMs: deps.config.SSE_HEARTBEAT_MS,
      retryMs: 2_000,
      logger: req.log,
    });
    stream.start();
    deps.registry.add(stream);

    let buffering = true;
    let lastSentSeq = resumeFrom ?? 0n;
    const pending: InboxEvent[] = [];
    const emit = (event: InboxEvent): void => {
      if (!accepts(event, session.methods, session.id)) return;
      if (event.seq !== null) {
        const seq = BigInt(event.seq);
        if (seq <= lastSentSeq) return;
        lastSentSeq = seq;
      }
      stream.send(event.name, event.data, event.seq ?? undefined);
    };
    let liveQueue = Promise.resolve();
    const enqueueLive = (event: InboxEvent): void => {
      liveQueue = liveQueue
        .then(async () => {
          // Creating a newer session marks this one disconnected. Checking immediately before each
          // live delivery prevents the superseded stream from double-forwarding during its next
          // heartbeat interval, including when the two streams live on different API instances.
          await deps.agentService.heartbeat(session.id);
          emit(event);
        })
        .catch((error: unknown) => {
          req.log.warn({ err: error, sessionId: session.id }, 'agent session is no longer active');
          stream.close();
        });
    };
    const unsubscribe = deps.hub.subscribe(inbox.id, (event) => {
      if (buffering) pending.push(event);
      else enqueueLive(event);
    });
    const heartbeat = setInterval(() => {
      void deps.agentService.heartbeat(session.id).catch((error: unknown) => {
        req.log.warn({ err: error, sessionId: session.id }, 'agent heartbeat failed');
        stream.close();
      });
    }, deps.config.SSE_HEARTBEAT_MS);
    heartbeat.unref();

    stream.onClose(() => {
      clearInterval(heartbeat);
      unsubscribe();
    });

    try {
      const latestSeq = await deps.queryService.latestSeq(inbox.id);
      stream.send(STREAM_EVENTS.ready, { inboxId: inbox.id, latestSeq: latestSeq.toString() });
      const captures =
        resumeFrom === null
          ? await deps.queryService.recent(inbox.id, query.backfill)
          : await deps.queryService.backlogAfter(
              inbox.id,
              resumeFrom,
              deps.config.SSE_BACKLOG_LIMIT,
            );
      for (const event of captures) {
        emit(requestCapturedEvent(event));
      }
      for (const event of await deps.agentService.pendingReplayEvents(inbox.id, session.id)) {
        emit({ name: STREAM_EVENTS.replayRequested, inboxId: inbox.id, seq: null, data: event });
      }
    } catch (error) {
      req.log.error({ err: error, sessionId: session.id }, 'agent backfill failed');
      stream.close();
      return;
    } finally {
      buffering = false;
    }

    for (const event of pending) enqueueLive(event);
  });

  router.post('/agent/deliveries', async (req: Request, res: Response) => {
    const input = reportDeliveryRequestSchema.parse(req.body);
    const authenticated = await deps.agentService.authenticate(
      input.sessionId,
      extractBearerToken(req.headers.authorization),
    );
    const reported = await deps.agentService.report(input, authenticated.inbox.id);
    sendJson(res, 200, reportDeliveryResponseSchema, reported);
  });

  return router;
}
