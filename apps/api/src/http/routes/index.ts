import express, { Router } from 'express';

import type { Config } from '../../config/env.js';
import type { PrismaClient } from '../../db/prisma.js';
import type { EventHub } from '../../events/hub.js';
import type { InboxService } from '../../services/inboxService.js';
import type { Metrics } from '../../observability/metrics.js';
import { createPruneService, type PruneService } from '../../services/pruneService.js';
import { createAgentService } from '../../services/agentService.js';
import { createReplayService } from '../../services/replayService.js';
import { createRequestQueryService } from '../../services/requestQueryService.js';
import type { SseRegistry } from '../sse.js';
import { createInboxRouter } from './inboxes.js';
import { createAgentRouter } from './agent.js';
import { createReplayRouter } from './replays.js';
import { createRequestRouter } from './requests.js';
import { createStreamRouter } from './stream.js';
import { createOpsRouter } from './ops.js';
import { createOpenApiRouter } from './openapi.js';

export interface ApiRouterDependencies {
  readonly config: Config;
  readonly prisma: PrismaClient;
  readonly inboxService: InboxService;
  readonly hub: EventHub;
  readonly streams: SseRegistry;
  readonly metrics?: Metrics;
  readonly pruneService?: PruneService;
}

/**
 * Composition point for the versioned API surface. Each feature contributes one router here, which
 * keeps `createApp` free of knowledge about individual endpoints.
 *
 * JSON parsing is mounted on this router rather than on the application, because the capture endpoint
 * lives outside `/api/v1` and must read raw bytes — a JSON parser there would consume the stream and
 * destroy the exact payload that signatures are computed over.
 */
export function createApiRouter(deps: ApiRouterDependencies): Router {
  const router = Router();

  router.use(express.json({ limit: '256kb' }));

  const queryService = createRequestQueryService(deps.prisma);
  const agentService = createAgentService({
    prisma: deps.prisma,
    config: deps.config,
    ...(deps.metrics !== undefined ? { metrics: deps.metrics } : {}),
  });
  const pruneService = deps.pruneService ?? createPruneService(deps.prisma, deps.metrics);

  router.use(createInboxRouter({ service: deps.inboxService, config: deps.config }));
  router.use(createOpenApiRouter());
  router.use(createOpsRouter(deps.config, pruneService));

  router.use(
    createAgentRouter({
      config: deps.config,
      hub: deps.hub,
      registry: deps.streams,
      inboxService: deps.inboxService,
      queryService,
      agentService,
    }),
  );

  router.use(
    createRequestRouter({
      prisma: deps.prisma,
      inboxService: deps.inboxService,
      queryService,
      config: deps.config,
    }),
  );

  router.use(
    createReplayRouter({
      prisma: deps.prisma,
      config: deps.config,
      service: createReplayService({
        prisma: deps.prisma,
        config: deps.config,
        ...(deps.metrics !== undefined ? { metrics: deps.metrics } : {}),
      }),
      agentService,
    }),
  );

  router.use(
    createStreamRouter({
      config: deps.config,
      hub: deps.hub,
      inboxService: deps.inboxService,
      queryService,
      registry: deps.streams,
    }),
  );

  return router;
}
