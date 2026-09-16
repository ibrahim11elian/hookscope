import { ConfigError, loadConfig } from './config/env.js';
import { createPrismaClient } from './db/prisma.js';
import { EventHub } from './events/hub.js';
import { NotifyBridge } from './events/notifyBridge.js';
import { createApp } from './http/app.js';
import { SseRegistry } from './http/sse.js';
import { createLogger } from './observability/logger.js';
import { Metrics } from './observability/metrics.js';
import { createPruneService, startPruneScheduler } from './services/pruneService.js';
import { installProcessHandlers, startServer } from './server.js';

/**
 * Composition root: the only place that reads the environment and constructs real dependencies.
 * Everything below takes what it needs as an argument, which is what makes the HTTP layer testable
 * without a running server.
 */
async function main(): Promise<void> {
  let config;
  try {
    config = loadConfig(process.env);
  } catch (error) {
    // Config failures happen before a logger exists, so they go straight to stderr — and they are
    // fatal rather than defaulted, so a typo cannot silently change behaviour in production.
    if (error instanceof ConfigError) {
      process.stderr.write(`${error.message}\n`);
      process.exit(1);
    }
    throw error;
  }

  const logger = createLogger(config);
  const prisma = createPrismaClient(config, logger);

  const hub = new EventHub({ logger });
  const streams = new SseRegistry();
  const bridge = new NotifyBridge({
    databaseUrl: config.DATABASE_URL,
    hub,
    logger: logger.child({ component: 'event-bridge' }),
  });

  // Started before the server accepts traffic, so the first capture cannot be published into a
  // listener that does not exist yet.
  await bridge.start();

  const metrics = new Metrics({ hub, streams, bridge });
  const pruneService = createPruneService(prisma, metrics);
  const stopPruneScheduler = startPruneScheduler(
    pruneService,
    config.PRUNE_INTERVAL_MS,
    (error) => {
      logger.error({ err: error }, 'scheduled retention prune failed');
    },
  );

  const app = createApp({ config, prisma, logger, hub, streams, bridge, metrics, pruneService });

  const running = await startServer({
    app,
    port: config.PORT,
    logger,
    prisma,
    // Order matters: stop taking new events, close the long-lived streams so the server can finish
    // closing, drop subscribers, then close the database.
    onShutdown: [
      stopPruneScheduler,
      async () => {
        await bridge.stop();
      },
      () => {
        streams.closeAll();
      },
      () => {
        hub.close();
      },
    ],
  });

  installProcessHandlers(running, logger);
}

await main();
