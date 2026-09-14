import type { Express } from 'express';

import { loadConfig, type Config } from '../../src/config/env.js';
import { createPrismaClient, type PrismaClient } from '../../src/db/prisma.js';
import { EventHub } from '../../src/events/hub.js';
import { NotifyBridge } from '../../src/events/notifyBridge.js';
import { createApp } from '../../src/http/app.js';
import { SseRegistry } from '../../src/http/sse.js';
import { createSilentLogger } from '../../src/observability/logger.js';

export interface TestHarness {
  readonly app: Express;
  readonly prisma: PrismaClient;
  readonly config: Config;
  readonly hub: EventHub;
  readonly streams: SseRegistry;
  /** Present only when the harness was created with `withEventBridge: true`. */
  readonly bridge: NotifyBridge | undefined;
  dispose(): Promise<void>;
}

export interface TestHarnessOptions {
  /**
   * Creates the LISTEN bridge so events published by a capture can reach the hub. Off by default
   * because most tests do not need a second database connection. The caller starts it.
   */
  readonly withEventBridge?: boolean;
}

/**
 * Builds the real application against the real database, with logging silenced. Nothing is mocked:
 * these tests are here to catch the wiring mistakes that unit tests with fakes cannot see.
 */
export function createTestHarness(
  env: Partial<NodeJS.ProcessEnv> = {},
  options: TestHarnessOptions = {},
): TestHarness {
  const config = loadConfig({
    ...process.env,
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    ...env,
  });

  const logger = createSilentLogger();
  const prisma = createPrismaClient(config, logger);
  const hub = new EventHub({ logger });
  const streams = new SseRegistry();
  const app = createApp({ config, prisma, logger, hub, streams, version: 'test' });

  const bridge =
    options.withEventBridge === true
      ? new NotifyBridge({ databaseUrl: config.DATABASE_URL, hub, logger })
      : undefined;

  return {
    app,
    prisma,
    config,
    hub,
    streams,
    bridge,
    async dispose() {
      if (bridge !== undefined) await bridge.stop();
      streams.closeAll();
      hub.close();
      await prisma.$disconnect();
    },
  };
}
