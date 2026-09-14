/**
 * Reconnection backoff, shared by the API's LISTEN bridge and the CLI agent's stream client.
 */

export interface BackoffOptions {
  /** Delay for the first retry. */
  readonly baseMs?: number;
  readonly maxMs?: number;
  readonly factor?: number;
  /**
   * Fraction of the delay that is randomised, from 0 (none) to 1 (the whole delay).
   *
   * Defaults to equal jitter rather than full jitter: full jitter can return a delay near zero, which
   * means a fleet of clients reconnecting to a server that has just come back up will hammer it
   * immediately. Half the delay is always waited.
   */
  readonly jitter?: number;
  readonly random?: () => number;
}

const DEFAULTS = {
  baseMs: 500,
  maxMs: 30_000,
  factor: 2,
  jitter: 0.5,
} as const;

/**
 * Delay before retry number `attempt` (1-based).
 *
 * Jitter matters as much as the growth: without it, every client that lost its connection to the same
 * server retries in lockstep, producing a thundering herd exactly when the server is most fragile.
 */
export function computeBackoffMs(attempt: number, options?: BackoffOptions): number {
  if (!Number.isFinite(attempt) || attempt < 1) {
    throw new RangeError(`Backoff attempt must be a positive integer, received ${String(attempt)}`);
  }

  const baseMs = options?.baseMs ?? DEFAULTS.baseMs;
  const maxMs = options?.maxMs ?? DEFAULTS.maxMs;
  const factor = options?.factor ?? DEFAULTS.factor;
  const jitter = Math.min(1, Math.max(0, options?.jitter ?? DEFAULTS.jitter));
  const random = options?.random ?? Math.random;

  // Exponent is capped before the multiplication so a long outage cannot overflow to Infinity.
  const exponent = Math.min(attempt - 1, 32);
  const uncapped = baseMs * Math.pow(factor, exponent);
  const ceiling = Math.min(maxMs, uncapped);

  const fixed = ceiling * (1 - jitter);
  const randomised = ceiling * jitter * random();

  return Math.max(1, Math.round(fixed + randomised));
}
