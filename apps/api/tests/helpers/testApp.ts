import type { Express } from 'express';

import { loadConfig, type Config } from '../../src/config/env.js';
import { createPrismaClient, type PrismaClient } from '../../src/db/prisma.js';
import { createApp } from '../../src/http/app.js';
import { createSilentLogger } from '../../src/observability/logger.js';

export interface TestHarness {
  readonly app: Express;
  readonly prisma: PrismaClient;
  readonly config: Config;
  dispose(): Promise<void>;
}

/**
 * Builds the real application against the real database, with logging silenced. Nothing is mocked:
 * these tests are here to catch the wiring mistakes that unit tests with fakes cannot see.
 */
export function createTestHarness(overrides: Partial<NodeJS.ProcessEnv> = {}): TestHarness {
  const config = loadConfig({
    ...process.env,
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    ...overrides,
  });

  const logger = createSilentLogger();
  const prisma = createPrismaClient(config, logger);
  const app = createApp({ config, prisma, logger, version: 'test' });

  return {
    app,
    prisma,
    config,
    async dispose() {
      await prisma.$disconnect();
    },
  };
}
