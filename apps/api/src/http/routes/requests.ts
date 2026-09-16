import {
  capturedRequestDetailSchema,
  listRequestsQuerySchema,
  listRequestsResponseSchema,
  verifyRequestSchema,
  verifyResponseSchema,
} from '@hookscope/shared';
import { verifySignature } from '@hookscope/shared/signatures';
import { Router, type Request, type Response } from 'express';

import type { Config } from '../../config/env.js';
import type { PrismaClient } from '../../db/prisma.js';
import type { InboxService } from '../../services/inboxService.js';
import { toStringMap, type RequestQueryService } from '../../services/requestQueryService.js';
import { requireCapturedRequest, requireInbox } from '../middleware/auth.js';
import { rateLimit, TokenBucketRateLimiter } from '../rateLimit.js';
import { sendJson } from '../respond.js';

/** Shared instance for requests that carried no body; verification still runs over zero bytes. */
const EMPTY_BODY = new Uint8Array(0);

export interface RequestRouterDependencies {
  readonly prisma: PrismaClient;
  readonly inboxService: InboxService;
  readonly queryService: RequestQueryService;
  readonly config: Pick<Config, 'VERIFY_RATE_PER_MIN'>;
}

export function createRequestRouter(deps: RequestRouterDependencies): Router {
  const router = Router();
  const { inboxService, queryService, prisma } = deps;
  const verifyLimiter = new TokenBucketRateLimiter({
    limit: deps.config.VERIFY_RATE_PER_MIN,
    windowMs: 60_000,
  });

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
      const detail = await queryService.detailFromCaptured(req.capturedRequest);

      sendJson(res, 200, capturedRequestDetailSchema, detail);
    },
  );

  /**
   * Verifies a captured request's signature.
   *
   * Answers 200 even when the signature is invalid: verification *ran*, and its result is "invalid
   * because the digest did not match". A 4xx would conflate a failed verification with a malformed
   * request, and the diagnostic is the whole product here.
   */
  router.post(
    '/requests/:id/verify',
    requireCapturedRequest(prisma),
    rateLimit({
      limiter: verifyLimiter,
      keyFor: (req) => req.inbox.id,
      message: 'Too many signature checks for this inbox. Try again shortly.',
    }),
    (req: Request, res: Response) => {
      const input = verifyRequestSchema.parse(req.body);
      const captured = req.capturedRequest;

      const result = verifySignature(input, {
        // The exact stored bytes. Anything that re-serialised the body would change whitespace and key
        // order and break the digest.
        rawBody: captured.body ?? EMPTY_BODY,
        headers: toStringMap(captured.headers),
        // The instant the provider delivered the request, not now. A webhook inspected an hour later was
        // still perfectly timely when it arrived; comparing against wall-clock time would report every
        // stored request as outside its timestamp tolerance.
        now: captured.receivedAt,
      });

      // The scheme and the verdict are useful in logs. The secret is not logged, here or anywhere.
      req.log.info(
        {
          capturedRequestId: captured.id,
          scheme: input.scheme,
          valid: result.valid,
          ...(result.valid ? {} : { reason: result.reason }),
        },
        'signature verification performed',
      );

      sendJson(res, 200, verifyResponseSchema, result);
    },
  );

  return router;
}
