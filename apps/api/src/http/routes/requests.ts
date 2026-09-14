import {
  AppError,
  capturedRequestDetailSchema,
  listRequestsQuerySchema,
  listRequestsResponseSchema,
} from '@hookscope/shared';
import { Router, type Request, type Response } from 'express';

import type { PrismaClient } from '../../db/prisma.js';
import type { InboxService } from '../../services/inboxService.js';
import type { RequestQueryService } from '../../services/requestQueryService.js';
import { requireCapturedRequest, requireInbox } from '../middleware/auth.js';
import { sendJson } from '../respond.js';

export interface RequestRouterDependencies {
  readonly prisma: PrismaClient;
  readonly inboxService: InboxService;
  readonly queryService: RequestQueryService;
}

export function createRequestRouter(deps: RequestRouterDependencies): Router {
  const router = Router();
  const { inboxService, queryService, prisma } = deps;

  router.get(
    '/inboxes/:id/requests',
    requireInbox(inboxService),
    async (req: Request, res: Response) => {
      const query = listRequestsQuerySchema.parse(req.query);

      const page = await queryService.list({
        inboxId: req.inbox.id,
        limit: query.limit,
        ...(query.cursor !== undefined ? { cursor: query.cursor } : {}),
        ...(query.method !== undefined ? { method: query.method } : {}),
        ...(query.path !== undefined ? { path: query.path } : {}),
        ...(query.q !== undefined ? { q: query.q } : {}),
      });

      sendJson(res, 200, listRequestsResponseSchema, page);
    },
  );

  router.get(
    '/requests/:id',
    requireCapturedRequest(prisma),
    async (req: Request, res: Response) => {
      const detail = await queryService.detail(req.capturedRequest.id, req.inbox.id);

      // The middleware already proved the request exists and belongs to this inbox, so a null here
      // means it was deleted in the interim.
      if (detail === null) throw AppError.notFound('No such captured request.');

      sendJson(res, 200, capturedRequestDetailSchema, detail);
    },
  );

  return router;
}
