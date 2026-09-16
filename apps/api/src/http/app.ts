import { API_BASE_PATH, AppError, INGEST_BASE_PATH } from '@hookscope/shared';
import cors, { type CorsOptions } from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';

import type { Config } from '../config/env.js';
import type { PrismaClient } from '../db/prisma.js';
import type { EventHub } from '../events/hub.js';
import type { NotifyBridge } from '../events/notifyBridge.js';
import type { Logger } from '../observability/logger.js';
import type { Metrics } from '../observability/metrics.js';
import type { PruneService } from '../services/pruneService.js';
import { createCaptureService } from '../services/captureService.js';
import { createInboxService } from '../services/inboxService.js';
import { errorHandler, notFoundHandler } from './middleware/error.js';
import { requestContext } from './middleware/requestContext.js';
import { createHealthRouter } from './routes/health.js';
import { createMetricsRouter } from './routes/ops.js';
import { createIngestRouter } from './routes/ingest.js';
import { createApiRouter } from './routes/index.js';
import type { SseRegistry } from './sse.js';

export interface AppDependencies {
  readonly config: Config;
  readonly prisma: PrismaClient;
  readonly logger: Logger;
  /**
   * Fan-out for live streams. Passed in rather than created here so the composition root owns its
   * lifetime alongside the LISTEN bridge that feeds it.
   */
  readonly hub: EventHub;
  /**
   * Open SSE streams. Owned by the composition root because shutdown has to close them: a graceful
   * stop would otherwise wait on connections that by design never end.
   */
  readonly streams: SseRegistry;
  readonly bridge?: Pick<NotifyBridge, 'connected'>;
  readonly metrics?: Metrics;
  readonly pruneService?: PruneService;
  readonly version?: string;
}

/**
 * Only the dashboard's own origin may call the API from a browser. Requests without an `Origin`
 * header — curl, the CLI agent, a webhook provider — are allowed through: CORS is a browser
 * protection, and enforcing it against non-browser clients would break every one of them while
 * protecting nobody.
 */
function corsOptions(config: Config): CorsOptions {
  const allowed = new Set(config.CORS_ALLOWED_ORIGINS);
  const allowAny = allowed.has('*');

  return {
    origin(origin, callback) {
      if (origin === undefined || allowAny || allowed.has(origin)) {
        callback(null, true);
        return;
      }
      callback(AppError.validationFailed(`Origin ${origin} is not allowed.`));
    },
    // Authorisation travels in a bearer header, never a cookie, so credentialed requests are not
    // needed and allowing them would only widen the attack surface.
    credentials: false,
    exposedHeaders: ['x-request-id', 'retry-after'],
    maxAge: 600,
  };
}

/**
 * Builds the HTTP application from explicit dependencies rather than importing singletons, so tests
 * can supply their own config, database, and logger without touching global state.
 */
export function createApp(deps: AppDependencies): Express {
  const { config, prisma, logger } = deps;
  const app = express();

  // Do not advertise the framework.
  app.disable('x-powered-by');

  // Trust the reverse proxy for the client address. Without this, every captured request's sourceIp
  // would be the load balancer's, which makes the field useless for debugging.
  app.set('trust proxy', config.TRUST_PROXY);

  // No HTML is served from this origin, so the HTML-oriented policies are turned off and the
  // transport and framing protections are kept.
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
    }),
  );

  app.use(requestContext(logger, deps.metrics));

  // Capture is mounted before CORS on purpose. A webhook provider sends no Origin header and would
  // pass either way, but a developer testing from a web page does send one, and refusing that request
  // would break a legitimate use of a URL whose entire job is to accept anything.
  const inboxService = createInboxService({ prisma, config });
  app.use(
    INGEST_BASE_PATH,
    createIngestRouter({
      config,
      inboxService,
      captureService: createCaptureService({
        prisma,
        config,
        ...(deps.metrics !== undefined ? { metrics: deps.metrics } : {}),
      }),
    }),
  );

  app.use(cors(corsOptions(config)));

  app.use(
    createHealthRouter({
      prisma,
      ...(deps.bridge !== undefined ? { bridge: deps.bridge } : {}),
      version: deps.version ?? '0.1.0',
    }),
  );

  if (deps.metrics !== undefined) {
    app.use(createMetricsRouter(config, deps.metrics));
  }

  app.use(
    API_BASE_PATH,
    createApiRouter({
      config,
      prisma,
      inboxService,
      hub: deps.hub,
      streams: deps.streams,
      ...(deps.metrics !== undefined ? { metrics: deps.metrics } : {}),
      ...(deps.pruneService !== undefined ? { pruneService: deps.pruneService } : {}),
    }),
  );

  app.use(notFoundHandler());
  app.use(errorHandler());

  return app;
}
