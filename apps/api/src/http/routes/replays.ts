import { createReplayRequestSchema, replayAttemptSchema } from '@hookscope/shared';
import { Router, type Request, type Response } from 'express';

import type { Config } from '../../config/env.js';
import type { PrismaClient } from '../../db/prisma.js';
import type { ReplayService } from '../../services/replayService.js';
import { toReplayDto } from '../../services/requestQueryService.js';
import type { AgentService } from '../../services/agentService.js';
import { requireCapturedRequest, requireReplayAttempt } from '../middleware/auth.js';
import { rateLimit, TokenBucketRateLimiter } from '../rateLimit.js';
import { sendJson } from '../respond.js';

export interface ReplayRouterDependencies {
  readonly prisma: PrismaClient;
  readonly config: Pick<Config, 'REPLAY_RATE_PER_MIN'>;
  readonly service: ReplayService;
  readonly agentService: AgentService;
}

export function createReplayRouter(deps: ReplayRouterDependencies): Router {
  const router = Router();
  const { prisma, service } = deps;

  // Replaying makes the server send outbound traffic on the caller's behalf, so it is limited per
  // inbox even though it is authenticated. This is what keeps a token holder from turning the service
  // into a traffic amplifier.
  const replayLimiter = new TokenBucketRateLimiter({
    limit: deps.config.REPLAY_RATE_PER_MIN,
    windowMs: 60_000,
  });

  router.post(
    '/requests/:id/replays',
    requireCapturedRequest(prisma),
    // After authorisation, so the bucket can be keyed on the inbox rather than the caller's address.
    rateLimit({
      limiter: replayLimiter,
      keyFor: (req) => req.inbox.id,
      message: 'Too many replays for this inbox. Try again shortly.',
    }),
    async (req: Request, res: Response) => {
      const input = createReplayRequestSchema.parse(req.body);

      const attempt =
        input.mode === 'AGENT'
          ? await deps.agentService.queueReplay(req.capturedRequest)
          : await service.replayDirect({
              capturedRequest: req.capturedRequest,
              targetUrl: input.targetUrl,
            });

      req.log.info(
        {
          capturedRequestId: req.capturedRequest.id,
          replayAttemptId: attempt.id,
          status: attempt.status,
          responseCode: attempt.responseCode,
          failureKind: attempt.failureKind,
          durationMs: attempt.durationMs,
        },
        'replay attempted',
      );

      res.setHeader('location', `/api/v1/replays/${attempt.id}`);
      sendJson(res, input.mode === 'AGENT' ? 202 : 201, replayAttemptSchema, attempt);
    },
  );

  router.get('/replays/:id', requireReplayAttempt(prisma), (req: Request, res: Response) => {
    sendJson(res, 200, replayAttemptSchema, toReplayDto(req.replayAttempt));
  });

  return router;
}
