import { createServer, type Server } from 'node:http';

import type { Express } from 'express';

import type { PrismaClient } from './db/prisma.js';
import type { Logger } from './observability/logger.js';

export interface StartServerOptions {
  readonly app: Express;
  readonly port: number;
  readonly logger: Logger;
  readonly prisma: PrismaClient;
  /**
   * Extra teardown steps, run before the database is disconnected. Long-lived resources such as SSE
   * subscriptions and the LISTEN client register here so shutdown stays in one place.
   */
  readonly onShutdown?: readonly (() => Promise<void> | void)[];
  /** How long to wait for in-flight work before forcing exit. */
  readonly shutdownGraceMs?: number;
}

export interface RunningServer {
  readonly server: Server;
  readonly port: number;
  shutdown(reason: string): Promise<void>;
}

const DEFAULT_GRACE_MS = 10_000;

export async function startServer(options: StartServerOptions): Promise<RunningServer> {
  const { app, logger, prisma } = options;
  const graceMs = options.shutdownGraceMs ?? DEFAULT_GRACE_MS;
  const server = createServer(app);

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });

  const address = server.address();
  const boundPort = typeof address === 'object' && address !== null ? address.port : options.port;

  logger.info({ port: boundPort }, 'server listening');

  let shuttingDown = false;

  async function shutdown(reason: string): Promise<void> {
    // A second signal while shutting down must not start a second teardown.
    if (shuttingDown) return;
    shuttingDown = true;

    logger.info({ reason }, 'shutdown started');

    // Anything still running after the grace period is not going to finish. Exiting non-zero tells
    // the orchestrator this was not a clean stop.
    const forceExit = setTimeout(() => {
      logger.error({ graceMs }, 'shutdown timed out, forcing exit');
      process.exit(1);
    }, graceMs);
    forceExit.unref();

    // Stop accepting new connections first, so nothing new arrives while dependencies are closing.
    await new Promise<void>((resolve) => {
      server.close(() => {
        resolve();
      });
    });

    // Idle keep-alive sockets would otherwise hold the process open for their full timeout.
    server.closeIdleConnections();

    for (const step of options.onShutdown ?? []) {
      try {
        await step();
      } catch (error) {
        logger.error({ err: error }, 'shutdown step failed');
      }
    }

    try {
      await prisma.$disconnect();
    } catch (error) {
      logger.error({ err: error }, 'failed to disconnect from the database');
    }

    clearTimeout(forceExit);
    logger.info({ reason }, 'shutdown complete');
  }

  return { server, port: boundPort, shutdown };
}

/**
 * Signal and fatal-error wiring.
 *
 * An unhandled rejection or uncaught exception leaves the process in an unknown state, so it is
 * logged and the process exits rather than limping on: an orchestrator restarting a clean process is
 * far safer than serving traffic from one whose invariants may be broken.
 */
export function installProcessHandlers(running: RunningServer, logger: Logger): () => void {
  const onSignal = (signal: NodeJS.Signals) => {
    void running.shutdown(signal).then(() => {
      process.exit(0);
    });
  };

  const onUnhandledRejection = (reason: unknown) => {
    logger.fatal({ err: reason }, 'unhandled promise rejection');
    void running.shutdown('unhandledRejection').then(() => {
      process.exit(1);
    });
  };

  const onUncaughtException = (error: Error) => {
    logger.fatal({ err: error }, 'uncaught exception');
    void running.shutdown('uncaughtException').then(() => {
      process.exit(1);
    });
  };

  process.on('SIGTERM', onSignal);
  process.on('SIGINT', onSignal);
  process.on('unhandledRejection', onUnhandledRejection);
  process.on('uncaughtException', onUncaughtException);

  return () => {
    process.off('SIGTERM', onSignal);
    process.off('SIGINT', onSignal);
    process.off('unhandledRejection', onUnhandledRejection);
    process.off('uncaughtException', onUncaughtException);
  };
}
