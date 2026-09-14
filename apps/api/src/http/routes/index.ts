import express, { Router } from 'express';

import type { Config } from '../../config/env.js';
import type { PrismaClient } from '../../db/prisma.js';
import { createInboxService } from '../../services/inboxService.js';
import { createInboxRouter } from './inboxes.js';

export interface ApiRouterDependencies {
  readonly config: Config;
  readonly prisma: PrismaClient;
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

  const inboxService = createInboxService({ prisma: deps.prisma, config: deps.config });
  router.use(createInboxRouter({ service: inboxService, config: deps.config }));

  return router;
}
