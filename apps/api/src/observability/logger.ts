import { REDACTED_LOG_HEADERS, REDACTED_PLACEHOLDER } from '@hookscope/shared';
import { pino, type Logger, type LoggerOptions } from 'pino';

import type { Config } from '../config/env.js';

export type { Logger };

/**
 * Header values that must never reach the log stream, expressed as pino redaction paths. Captured
 * payload headers are still shown in the dashboard — that is the product — but a bearer token or a
 * provider's cookie has no business being written to disk or shipped to a log aggregator.
 */
function redactionPaths(): string[] {
  const containers = ['req.headers', 'request.headers', 'headers'];

  return containers.flatMap((container) =>
    REDACTED_LOG_HEADERS.map((header) => `${container}["${header}"]`),
  );
}

/**
 * Structured JSON logs only, with no pretty-printing transport. A transport runs in a worker thread,
 * which complicates graceful shutdown and can swallow the final log lines on exit — a bad trade for
 * developer comfort when `pnpm dev | pino-pretty` gives the same result.
 */
export function createLogger(config: Pick<Config, 'LOG_LEVEL' | 'NODE_ENV'>): Logger {
  const options: LoggerOptions = {
    level: config.LOG_LEVEL,
    base: { service: 'hookscope-api', env: config.NODE_ENV },
    timestamp: pino.stdTimeFunctions.isoTime,
    // Emit `"level":"info"` rather than pino's numeric default, so logs are readable without a
    // decoder ring in any aggregator.
    formatters: {
      level: (label) => ({ level: label }),
    },
    redact: {
      paths: redactionPaths(),
      censor: REDACTED_PLACEHOLDER,
      remove: false,
    },
  };

  return pino(options);
}

/** A logger that discards everything, for tests that assert behaviour rather than output. */
export function createSilentLogger(): Logger {
  return pino({ level: 'silent' });
}
