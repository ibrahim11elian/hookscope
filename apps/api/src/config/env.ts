import { LIMITS } from '@hookscope/shared';
import { z } from 'zod';

/**
 * Configuration is validated once, at startup, and the process refuses to start if anything is
 * missing or malformed. The alternative — reading `process.env` where it is needed — defers the
 * failure to the first request that happens to touch a bad value, which is the worst possible moment
 * to discover it.
 */

/** Environment variables arrive as strings, so booleans need an explicit, strict mapping. */
const booleanFromString = z
  .enum(['true', 'false', '1', '0'])
  .transform((value) => value === 'true' || value === '1');

const trustProxySchema = z
  .string()
  .default('false')
  .transform((value, ctx): boolean | number | string => {
    const normalized = value.trim();
    if (normalized === 'false' || normalized === '0' || normalized.length === 0) return false;
    if (normalized === 'true') return true;
    if (/^\d+$/.test(normalized)) return Number(normalized);
    if (normalized.split(',').every((entry) => entry.trim().length > 0)) return normalized;
    ctx.addIssue({
      code: 'custom',
      message: 'TRUST_PROXY must be false, true, a hop count, or a comma-separated proxy list.',
    });
    return z.NEVER;
  });

const portListSchema = z
  .string()
  .default('80,443')
  .transform((value) => value.split(',').map((port) => Number(port.trim())))
  .pipe(z.array(z.number().int().min(1).max(65_535)).min(1));

/**
 * `z.url()` is not sufficient here: `new URL('localhost:5173')` parses happily with the protocol
 * `localhost:`, so a common misconfiguration would pass validation and then never match a real
 * browser `Origin` header. The scheme is checked explicitly and the value is normalised to a bare
 * origin, which also forgives a trailing slash.
 */
function parseOrigin(value: string): URL | null {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

const originEntrySchema = z
  .string()
  .refine(
    (value) => value === '*' || parseOrigin(value) !== null,
    'Each CORS entry must be an http(s) origin such as https://app.example.com, or "*".',
  )
  .transform((value) => (value === '*' ? '*' : (parseOrigin(value)?.origin ?? value)));

const originListSchema = z
  .string()
  .transform((value) =>
    value
      .split(',')
      .map((origin) => origin.trim())
      .filter((origin) => origin.length > 0),
  )
  .pipe(z.array(originEntrySchema));

/** `PUBLIC_BASE_URL` is concatenated with paths, so a trailing slash would produce `//i/key`. */
const baseUrlSchema = z.url().transform((value) => value.replace(/\/+$/, ''));

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),

    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required.'),
    TRUST_PROXY: trustProxySchema,

    PUBLIC_BASE_URL: baseUrlSchema.default('http://localhost:4000'),
    // The default is expressed as the parsed value, not the raw string, because `.default()` on a
    // piped schema supplies the output.
    CORS_ALLOWED_ORIGINS: originListSchema.default(['http://localhost:5173']),

    // 32 MiB ceiling: past that, "store the whole body in one row" stops being a sensible design and
    // the answer would be object storage, which is out of scope.
    MAX_BODY_BYTES: z.coerce
      .number()
      .int()
      .min(1024)
      .max(32 * 1024 * 1024)
      .default(1_048_576),

    INBOX_TTL_HOURS: z.coerce
      .number()
      .int()
      .min(1)
      .max(24 * 30)
      .default(24),
    INBOX_MAX_REQUESTS: z.coerce.number().int().min(1).max(100_000).default(500),

    CAPTURE_RATE_PER_MIN: z.coerce.number().int().min(1).max(100_000).default(600),
    INBOX_CREATE_RATE_PER_HOUR: z.coerce.number().int().min(1).max(100_000).default(60),
    REPLAY_RATE_PER_MIN: z.coerce.number().int().min(1).max(100_000).default(60),
    VERIFY_RATE_PER_MIN: z.coerce.number().int().min(1).max(100_000).default(120),

    REPLAY_TIMEOUT_MS: z.coerce.number().int().min(100).max(120_000).default(10_000),
    REPLAY_ALLOWED_PORTS: portListSchema,
    ALLOW_PRIVATE_REPLAY_TARGETS: booleanFromString.default(false),

    SSE_HEARTBEAT_MS: z.coerce.number().int().min(1000).max(300_000).default(15_000),
    SSE_BACKLOG_LIMIT: z.coerce.number().int().min(1).max(LIMITS.sseBacklogMax).default(100),
    SSE_MAX_STREAMS_PER_INBOX: z.coerce.number().int().min(1).max(10_000).default(20),
    SSE_MAX_STREAMS_TOTAL: z.coerce.number().int().min(1).max(100_000).default(2_000),

    PRUNE_INTERVAL_MS: z.coerce.number().int().min(1000).max(86_400_000).default(300_000),

    OPS_TOKEN: z
      .string()
      .min(16)
      .regex(
        /^[A-Za-z0-9._~+/-]+=*$/,
        'OPS_TOKEN must contain only characters valid in a bearer token.',
      )
      .optional(),
  })
  .superRefine((value, ctx) => {
    if (value.NODE_ENV === 'production' && value.OPS_TOKEN === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['OPS_TOKEN'],
        message:
          'OPS_TOKEN is required in production: it is the only thing guarding /metrics and the ops endpoints.',
      });
    }

    if (value.NODE_ENV === 'production' && value.ALLOW_PRIVATE_REPLAY_TARGETS) {
      ctx.addIssue({
        code: 'custom',
        path: ['ALLOW_PRIVATE_REPLAY_TARGETS'],
        message:
          'ALLOW_PRIVATE_REPLAY_TARGETS must be false in production: enabling it turns the replay endpoint into a proxy into the network the server runs in.',
      });
    }

    if (value.CORS_ALLOWED_ORIGINS.includes('*') && value.NODE_ENV === 'production') {
      ctx.addIssue({
        code: 'custom',
        path: ['CORS_ALLOWED_ORIGINS'],
        message: 'A wildcard CORS origin is not permitted in production.',
      });
    }
  });

export type Config = z.infer<typeof envSchema>;

export class ConfigError extends Error {
  readonly issues: readonly string[];

  constructor(issues: readonly string[]) {
    super(`Invalid configuration:\n${issues.map((issue) => `  - ${issue}`).join('\n')}`);
    this.name = 'ConfigError';
    this.issues = issues;
  }
}

/**
 * Validates a raw environment. Kept as a pure function taking its source so tests can exercise the
 * rules without mutating `process.env`.
 */
export function loadConfig(source: NodeJS.ProcessEnv = process.env): Config {
  const result = envSchema.safeParse(source);

  if (!result.success) {
    throw new ConfigError(
      result.error.issues.map((issue) => {
        const path = issue.path.join('.');
        return path.length > 0 ? `${path}: ${issue.message}` : issue.message;
      }),
    );
  }

  return result.data;
}

/** Absolute capture URL for an inbox, built from the configured public origin. */
export function captureUrlFor(config: Pick<Config, 'PUBLIC_BASE_URL'>, ingestKey: string): string {
  return `${config.PUBLIC_BASE_URL}/i/${ingestKey}`;
}
