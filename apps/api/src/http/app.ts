import { API_BASE_PATH, AppError } from '@hookscope/shared';
import cors, { type CorsOptions } from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';

import type { Config } from '../config/env.js';
import type { PrismaClient } from '../db/prisma.js';
import type { Logger } from '../observability/logger.js';
import { errorHandler, notFoundHandler } from './middleware/error.js';
import { requestContext } from './middleware/requestContext.js';
import { createHealthRouter } from './routes/health.js';

export interface AppDependencies {
  readonly config: Config;
  readonly prisma: PrismaClient;
  readonly logger: Logger;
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
  app.set('trust proxy', true);

  // No HTML is served from this origin, so the HTML-oriented policies are turned off and the
  // transport and framing protections are kept.
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
    }),
  );

  app.use(requestContext(logger));
  app.use(cors(corsOptions(config)));

  app.use(createHealthRouter({ prisma, version: deps.version ?? '0.1.0' }));

  // JSON parsing is mounted on the API surface only. The capture endpoint must read raw bytes, and a
  // JSON parser there would consume the stream and destroy the exact payload signatures cover.
  const api = express.Router();
  api.use(express.json({ limit: '256kb' }));
  app.use(API_BASE_PATH, api);

  app.use(notFoundHandler());
  app.use(errorHandler());

  return app;
}
