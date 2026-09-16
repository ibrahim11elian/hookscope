import { AppError } from '@hookscope/shared';
import type { NextFunction, Request, RequestHandler, Response } from 'express';

/**
 * An in-process token bucket.
 *
 * Continuous refill rather than a fixed window, because a fixed window lets a caller spend the whole
 * quota in the last instant of one window and again in the first instant of the next — twice the
 * intended rate at the boundary.
 *
 * The counters are per process. With more than one API instance the effective limit multiplies by the
 * instance count, which is a deliberate trade: the alternative is a shared store (Redis, or a
 * PostgreSQL round trip on the hot capture path) and this project keeps its dependency list to one
 * database. The limits here exist to stop a scraper making a demo expensive, not to enforce a billing
 * quota, and that job survives the imprecision. `docs/engineering-decisions.md` records the trade and
 * what changing it would take.
 */

export interface RateLimitDecision {
  readonly allowed: boolean;
  readonly remaining: number;
  readonly retryAfterSeconds: number;
  readonly resetSeconds: number;
}

export interface TokenBucketOptions {
  /** Sustained requests permitted per window, and the bucket's burst capacity. */
  readonly limit: number;
  readonly windowMs: number;
  /** Upper bound on tracked keys, so an attacker cycling keys cannot grow memory without bound. */
  readonly maxKeys?: number;
  /** Injected in tests to avoid sleeping. */
  readonly now?: () => number;
}

interface BucketState {
  tokens: number;
  updatedAt: number;
}

const DEFAULT_MAX_KEYS = 20_000;

export class TokenBucketRateLimiter {
  private readonly buckets = new Map<string, BucketState>();
  private readonly limit: number;
  private readonly maxKeys: number;
  private readonly tokensPerMs: number;
  private readonly now: () => number;

  constructor(options: TokenBucketOptions) {
    if (options.limit <= 0) throw new RangeError('Rate limit must be positive.');
    if (options.windowMs <= 0) throw new RangeError('Rate limit window must be positive.');

    this.limit = options.limit;
    this.maxKeys = options.maxKeys ?? DEFAULT_MAX_KEYS;
    this.tokensPerMs = options.limit / options.windowMs;
    this.now = options.now ?? Date.now;
  }

  get size(): number {
    return this.buckets.size;
  }

  consume(key: string): RateLimitDecision {
    const now = this.now();
    const bucket = this.buckets.get(key) ?? { tokens: this.limit, updatedAt: now };

    const refilled = Math.min(
      this.limit,
      bucket.tokens + (now - bucket.updatedAt) * this.tokensPerMs,
    );
    bucket.updatedAt = now;

    if (refilled < 1) {
      bucket.tokens = refilled;
      this.store(key, bucket, now);

      const msUntilOneToken = (1 - refilled) / this.tokensPerMs;
      return {
        allowed: false,
        remaining: 0,
        // Always at least a second: a `Retry-After: 0` invites an immediate retry that will also fail.
        retryAfterSeconds: Math.max(1, Math.ceil(msUntilOneToken / 1000)),
        resetSeconds: Math.ceil((this.limit - refilled) / this.tokensPerMs / 1000),
      };
    }

    bucket.tokens = refilled - 1;
    this.store(key, bucket, now);

    return {
      allowed: true,
      remaining: Math.floor(bucket.tokens),
      retryAfterSeconds: 0,
      resetSeconds: Math.ceil((this.limit - bucket.tokens) / this.tokensPerMs / 1000),
    };
  }

  /**
   * Stores the bucket, dropping fully-refilled entries and, if the map has grown past its bound,
   * sweeping idle keys. Pruning on write avoids a background timer that would have to be torn down on
   * shutdown.
   */
  private store(key: string, bucket: BucketState, now: number): void {
    // A bucket back at capacity is indistinguishable from a brand new one, so it need not be kept.
    if (bucket.tokens >= this.limit) {
      this.buckets.delete(key);
      return;
    }

    this.buckets.set(key, bucket);

    if (this.buckets.size <= this.maxKeys) return;

    for (const [candidate, state] of this.buckets) {
      const wouldBeFull = state.tokens + (now - state.updatedAt) * this.tokensPerMs >= this.limit;
      if (wouldBeFull) this.buckets.delete(candidate);
    }

    // A flood of brand-new keys can fill every bucket before any becomes idle. Keep the memory bound
    // hard in that case; the oldest key is the least useful state to retain.
    while (this.buckets.size > this.maxKeys) {
      const oldest = this.buckets.keys().next().value;
      if (oldest === undefined) break;
      this.buckets.delete(oldest);
    }
  }

  reset(): void {
    this.buckets.clear();
  }
}

export interface RateLimitMiddlewareOptions {
  readonly limiter: TokenBucketRateLimiter;
  /** Returns the bucket key, or null to skip limiting for this request. */
  readonly keyFor: (req: Request) => string | null;
  readonly message: string;
}

export function rateLimit(options: RateLimitMiddlewareOptions): RequestHandler {
  return function rateLimitMiddleware(req: Request, res: Response, next: NextFunction): void {
    const key = options.keyFor(req);
    if (key === null) {
      next();
      return;
    }

    const decision = options.limiter.consume(key);

    // Draft RFC field names, so a client can back off before being told to.
    res.setHeader('ratelimit-remaining', String(decision.remaining));
    res.setHeader('ratelimit-reset', String(decision.resetSeconds));

    if (!decision.allowed) {
      next(AppError.rateLimited(options.message, decision.retryAfterSeconds));
      return;
    }

    next();
  };
}

/**
 * Rate-limit key for an unauthenticated caller. `req.ip` already honours `trust proxy`, and a missing
 * address collapses to a shared bucket rather than being waved through.
 */
export function clientIpKey(req: Request): string {
  return req.ip ?? 'unknown';
}
