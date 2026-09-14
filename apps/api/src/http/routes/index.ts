import express, { Router } from 'express';

import type { Config } from '../../config/env.js';
import type { PrismaClient } from '../../db/prisma.js';
import type { EventHub } from '../../events/hub.js';
import type { InboxService } from '../../services/inboxService.js';
import { createReplayService } from '../../services/replayService.js';
import { createRequestQueryService } from '../../services/requestQueryService.js';
import type { SseRegistry } from '../sse.js';
import { createInboxRouter } from './inboxes.js';
import { createReplayRouter } from './replays.js';
import { createRequestRouter } from './requests.js';
import { createStreamRouter } from './stream.js';

export interface ApiRouterDependencies {
  readonly config: Config;
  readonly prisma: PrismaClient;
  readonly inboxService: InboxService;
  readonly hub: EventHub;
  readonly streams: SseRegistry;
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

  router.use(createInboxRouter({ service: deps.inboxService, config: deps.config }));

  router.use(
    createRequestRouter({
      prisma: deps.prisma,
      inboxService: deps.inboxService,
      queryService,
    }),
  );

  router.use(
    createReplayRouter({
      prisma: deps.prisma,
      config: deps.config,
      service: createReplayService({ prisma: deps.prisma, config: deps.config }),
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
