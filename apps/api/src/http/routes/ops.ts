import { Router, type Request, type Response } from 'express';

import type { Config } from '../../config/env.js';
import type { Metrics } from '../../observability/metrics.js';
import type { PruneService } from '../../services/pruneService.js';
import { requireOpsToken } from '../middleware/opsAuth.js';

export function createMetricsRouter(config: Pick<Config, 'OPS_TOKEN'>, metrics: Metrics): Router {
  const router = Router();
  router.get('/metrics', requireOpsToken(config), async (_req: Request, res: Response) => {
    res.type(metrics.registry.contentType).send(await metrics.registry.metrics());
  });
  return router;
}

export function createOpsRouter(
  config: Pick<Config, 'OPS_TOKEN'>,
  pruneService: PruneService,
): Router {
  const router = Router();
  router.post('/ops/prune', requireOpsToken(config), async (req: Request, res: Response) => {
    const result = await pruneService.prune();
    req.log.info(result, 'retention prune completed');
    res.status(200).json(result);
  });
  return router;
}
