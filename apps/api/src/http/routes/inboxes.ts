import {
  createInboxRequestSchema,
  createInboxResponseSchema,
  inboxSchema,
} from '@hookscope/shared';
import { Router, type Request, type Response } from 'express';

import type { Config } from '../../config/env.js';
import type { InboxService } from '../../services/inboxService.js';
import { requireInbox } from '../middleware/auth.js';
import { clientIpKey, rateLimit, TokenBucketRateLimiter } from '../rateLimit.js';
import { sendJson } from '../respond.js';

export interface InboxRouterDependencies {
  readonly service: InboxService;
  readonly config: Pick<Config, 'INBOX_CREATE_RATE_PER_HOUR'>;
}

export function createInboxRouter(deps: InboxRouterDependencies): Router {
  const router = Router();
  const { service } = deps;

  // Inbox creation is the one write available to an unauthenticated caller, so it is rate limited per
  // client address. Without this, a script can mint inboxes until the table is the size of the disk.
  const createLimiter = new TokenBucketRateLimiter({
    limit: deps.config.INBOX_CREATE_RATE_PER_HOUR,
    windowMs: 60 * 60 * 1000,
  });

  router.post(
    '/inboxes',
    rateLimit({
      limiter: createLimiter,
      keyFor: clientIpKey,
      message: 'Too many inboxes created from this address. Try again shortly.',
    }),
    async (req: Request, res: Response) => {
      const input = createInboxRequestSchema.parse(req.body ?? {});
      const created = await service.create(input);

      req.log.info({ inboxId: created.inbox.id }, 'inbox created');

      res.setHeader('location', `/api/v1/inboxes/${created.inbox.id}`);
      res.setHeader('cache-control', 'no-store');
      // The capability token appears in this response and nowhere else, ever.
      sendJson(res, 201, createInboxResponseSchema, created);
    },
  );

  router.get('/inboxes/:id', requireInbox(service), (req: Request, res: Response) => {
    sendJson(res, 200, inboxSchema, service.toDto(req.inbox));
  });

  router.delete('/inboxes/:id', requireInbox(service), async (req: Request, res: Response) => {
    await service.delete(req.inbox.id);
    req.log.info({ inboxId: req.inbox.id }, 'inbox deleted');
    res.status(204).end();
  });

  return router;
}
