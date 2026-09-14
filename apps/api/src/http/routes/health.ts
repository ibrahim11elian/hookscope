import { AppError } from '@hookscope/shared';
import { Router, type Request, type Response } from 'express';

import { checkDatabase, type PrismaClient } from '../../db/prisma.js';

export interface HealthRouterDependencies {
  readonly prisma: PrismaClient;
  readonly version: string;
}

/**
 * Two probes with different jobs, which orchestrators treat differently:
 *
 *  - liveness answers "is this process alive?" and must not depend on anything external, or a brief
 *    database blip would get a healthy process killed and restarted for no reason;
 *  - readiness answers "should traffic be routed here?" and therefore does check the database, so an
 *    instance that cannot serve is removed from the pool instead of returning errors.
 */
export function createHealthRouter(deps: HealthRouterDependencies): Router {
  const router = Router();
  const startedAt = Date.now();

  router.get('/healthz', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      version: deps.version,
      uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
    });
  });

  router.get('/readyz', async (_req: Request, res: Response) => {
    try {
      await checkDatabase(deps.prisma);
    } catch (cause) {
      throw AppError.serviceUnavailable('The database is not reachable.', cause);
    }

    res.json({ status: 'ready' });
  });

  return router;
}
