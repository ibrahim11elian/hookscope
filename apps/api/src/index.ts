import { ConfigError, loadConfig } from './config/env.js';
import { createPrismaClient } from './db/prisma.js';
import { createApp } from './http/app.js';
import { createLogger } from './observability/logger.js';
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

  const app = createApp({ config, prisma, logger });

  const running = await startServer({
    app,
    port: config.PORT,
    logger,
    prisma,
  });

  installProcessHandlers(running, logger);
}

await main();
