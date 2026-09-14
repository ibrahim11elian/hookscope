/**
 * Values that both the server and its clients must agree on. Anything that appears in a URL, a
 * validation bound, or a header decision lives here so there is exactly one source of truth.
 */

export const API_VERSION = 'v1';
export const API_BASE_PATH = '/api/v1';

/** Prefix for the public capture URL: `/i/{ingestKey}` plus an arbitrary suffix. */
export const INGEST_BASE_PATH = '/i';

/** HTTP methods accepted on a capture URL (Requirement 3.2). */
export const CAPTURE_METHODS = [
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'HEAD',
  'OPTIONS',
] as const;
export type CaptureMethod = (typeof CAPTURE_METHODS)[number];

export const LIMITS = {
  /** Inbox display name (Requirement 1.5). */
  inboxNameMaxLength: 80,
  /** Default and maximum page size for request listing (Requirement 4.1). */
  requestPageSizeDefault: 50,
  requestPageSizeMax: 200,
  /** Free-text search term length. */
  searchTermMaxLength: 200,
  /** Captured path suffix, matching the database column. */
  capturedPathMaxLength: 2048,
  /** Replay target URL, matching the database column. */
  replayTargetMaxLength: 2048,
  /** Replay response bodies are truncated before storage (Requirement 6.2). */
  replayResponseBodyMaxChars: 8192,
  /** Upper bound on events replayed when a stream resumes (Requirement 5.4). */
  sseBacklogMax: 500,
  /** Upper bound on `--backfill` for the CLI agent (Requirement 7.7). */
  agentBackfillMax: 100,
  /** Signing secret length accepted by the verification endpoint. */
  signingSecretMaxLength: 512,
  /** Opaque pagination cursor. */
  cursorMaxLength: 128,
} as const;

/**
 * Headers that must never be copied onto an outbound replay. The first group is hop-by-hop per
 * RFC 9110 §7.6.1; the rest are recomputed by the HTTP client and would otherwise describe the
 * original connection rather than the new one.
 */
export const HOP_BY_HOP_HEADERS = [
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
] as const;

export const NON_FORWARDABLE_HEADERS = [
  ...HOP_BY_HOP_HEADERS,
  'host',
  'content-length',
  'expect',
  'accept-encoding',
] as const;

/**
 * Headers whose values are replaced with `[redacted]` in logs. Captured payload headers are still
 * shown in the dashboard — that is the product — but they never reach the log stream verbatim.
 */
export const REDACTED_LOG_HEADERS = [
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
  'x-auth-token',
  'x-hookscope-token',
] as const;

export const REDACTED_PLACEHOLDER = '[redacted]';

/** Signature header names the dashboard can pre-select for a captured request. */
export const SIGNATURE_HEADER_HINTS = {
  stripe: 'stripe-signature',
  github: 'x-hub-signature-256',
} as const;
