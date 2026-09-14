import { PrismaClient } from '@prisma/client';

import type { Config } from '../config/env.js';
import type { Logger } from '../observability/logger.js';

export type { PrismaClient };

/**
 * Prisma emits log events rather than writing them itself, so they are routed through the same
 * structured logger as everything else instead of appearing as unstructured stdout noise.
 *
 * Query events are always subscribed at the client level but only forwarded when the configured log
 * level asks for them — cheaper than rebuilding the client to change verbosity, and it keeps the
 * event union statically known.
 */
export function createPrismaClient(
  config: Pick<Config, 'DATABASE_URL' | 'LOG_LEVEL'>,
  logger: Logger,
): PrismaClient {
  const client = new PrismaClient({
    datasources: { db: { url: config.DATABASE_URL } },
    log: [
      { emit: 'event', level: 'query' },
      { emit: 'event', level: 'warn' },
      { emit: 'event', level: 'error' },
    ],
  });

  const logQueries = config.LOG_LEVEL === 'debug' || config.LOG_LEVEL === 'trace';

  client.$on('query', (event) => {
    if (!logQueries) return;
    logger.debug({ durationMs: event.duration, query: event.query }, 'prisma query');
  });

  client.$on('warn', (event) => {
    logger.warn({ prisma: { message: event.message, target: event.target } }, 'prisma warning');
  });

  client.$on('error', (event) => {
    logger.error({ prisma: { message: event.message, target: event.target } }, 'prisma error');
  });

  return client;
}

/**
 * Readiness probe. A plain `SELECT 1` is enough: it proves the pool can hand out a connection and
 * the server is answering, which is what "ready to serve traffic" means here.
 */
export async function checkDatabase(prisma: PrismaClient): Promise<void> {
  await prisma.$queryRaw`SELECT 1`;
}
