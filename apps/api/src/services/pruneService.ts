import type { PrismaClient } from '../db/prisma.js';
import type { Metrics } from '../observability/metrics.js';

export interface PruneResult {
  readonly acquired: boolean;
  readonly deletedInboxes: number;
}

export interface PruneService {
  prune(): Promise<PruneResult>;
}

const PRUNE_LOCK_ID = 4_812_991;

export function createPruneService(prisma: PrismaClient, metrics?: Metrics): PruneService {
  return {
    async prune() {
      return prisma.$transaction(async (tx) => {
        const [lock] = await tx.$queryRaw<readonly { acquired: boolean }[]>`
          SELECT pg_try_advisory_xact_lock(${PRUNE_LOCK_ID}) AS acquired
        `;
        if (lock?.acquired !== true) return { acquired: false, deletedInboxes: 0 };

        const deleted = await tx.inbox.deleteMany({ where: { expiresAt: { lte: new Date() } } });
        if (deleted.count > 0) metrics?.prunedInboxes.inc(deleted.count);
        return { acquired: true, deletedInboxes: deleted.count };
      });
    },
  };
}

export function startPruneScheduler(
  service: PruneService,
  intervalMs: number,
  onError: (error: unknown) => void,
): () => void {
  const timer = setInterval(() => {
    void service.prune().catch(onError);
  }, intervalMs);
  timer.unref();
  return () => {
    clearInterval(timer);
  };
}
