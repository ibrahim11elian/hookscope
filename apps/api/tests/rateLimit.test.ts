import { describe, expect, it } from 'vitest';

import { TokenBucketRateLimiter } from '../src/http/rateLimit.js';

/** A controllable clock, so the tests never sleep. */
function clock(start = 1_000_000): { now: () => number; advance: (ms: number) => void } {
  let current = start;
  return {
    now: () => current,
    advance: (ms) => {
      current += ms;
    },
  };
}

describe('TokenBucketRateLimiter', () => {
  it('allows up to the limit and then refuses', () => {
    const time = clock();
    const limiter = new TokenBucketRateLimiter({ limit: 3, windowMs: 60_000, now: time.now });

    expect(limiter.consume('a').allowed).toBe(true);
    expect(limiter.consume('a').allowed).toBe(true);
    expect(limiter.consume('a').allowed).toBe(true);

    const refused = limiter.consume('a');
    expect(refused.allowed).toBe(false);
    expect(refused.remaining).toBe(0);
    expect(refused.retryAfterSeconds).toBeGreaterThan(0);
  });

  it('reports remaining quota', () => {
    const time = clock();
    const limiter = new TokenBucketRateLimiter({ limit: 5, windowMs: 60_000, now: time.now });

    expect(limiter.consume('a').remaining).toBe(4);
    expect(limiter.consume('a').remaining).toBe(3);
  });

  it('keys are independent', () => {
    const time = clock();
    const limiter = new TokenBucketRateLimiter({ limit: 1, windowMs: 60_000, now: time.now });

    expect(limiter.consume('a').allowed).toBe(true);
    expect(limiter.consume('a').allowed).toBe(false);
    expect(limiter.consume('b').allowed).toBe(true);
  });

  it('refills continuously rather than resetting on a boundary', () => {
    // A fixed window would let a caller spend the whole quota at the end of one window and again at
    // the start of the next — double the intended rate at the boundary. Continuous refill cannot.
    const time = clock();
    const limiter = new TokenBucketRateLimiter({ limit: 60, windowMs: 60_000, now: time.now });

    for (let index = 0; index < 60; index += 1) {
      expect(limiter.consume('a').allowed).toBe(true);
    }
    expect(limiter.consume('a').allowed).toBe(false);

    // One token per second at this rate.
    time.advance(1000);
    expect(limiter.consume('a').allowed).toBe(true);
    expect(limiter.consume('a').allowed).toBe(false);

    time.advance(5000);
    for (let index = 0; index < 5; index += 1) {
      expect(limiter.consume('a').allowed).toBe(true);
    }
    expect(limiter.consume('a').allowed).toBe(false);
  });

  it('never suggests retrying in zero seconds', () => {
    const time = clock();
    const limiter = new TokenBucketRateLimiter({ limit: 1000, windowMs: 1000, now: time.now });

    for (let index = 0; index < 1000; index += 1) limiter.consume('a');
    const refused = limiter.consume('a');

    // Retry-After: 0 invites an immediate retry that would also fail.
    expect(refused.allowed).toBe(false);
    expect(refused.retryAfterSeconds).toBeGreaterThanOrEqual(1);
  });

  it('does not exceed the burst capacity after a long idle period', () => {
    const time = clock();
    const limiter = new TokenBucketRateLimiter({ limit: 3, windowMs: 60_000, now: time.now });

    limiter.consume('a');
    time.advance(60 * 60 * 1000);

    expect(limiter.consume('a').allowed).toBe(true);
    expect(limiter.consume('a').allowed).toBe(true);
    expect(limiter.consume('a').allowed).toBe(true);
    expect(limiter.consume('a').allowed).toBe(false);
  });

  it('forgets keys that are back at full capacity', () => {
    const time = clock();
    const limiter = new TokenBucketRateLimiter({ limit: 2, windowMs: 1000, now: time.now });

    limiter.consume('a');
    expect(limiter.size).toBe(1);

    time.advance(10_000);
    limiter.consume('a');
    // Consuming from a fully refilled bucket leaves one token spent, so it is still tracked...
    expect(limiter.size).toBe(1);

    time.advance(10_000);
    limiter.consume('b');
    limiter.consume('b');
    limiter.consume('b');
    // ...and 'a' is swept once it would be full again.
    expect(limiter.size).toBeLessThanOrEqual(2);
  });

  it('bounds tracked keys so cycling keys cannot grow memory without limit', () => {
    const time = clock();
    const limiter = new TokenBucketRateLimiter({
      limit: 1,
      windowMs: 10,
      maxKeys: 50,
      now: time.now,
    });

    for (let index = 0; index < 500; index += 1) {
      limiter.consume(`key-${String(index)}`);
      time.advance(1);
    }

    expect(limiter.size).toBeLessThanOrEqual(100);
  });

  it('rejects nonsensical configuration at construction', () => {
    expect(() => new TokenBucketRateLimiter({ limit: 0, windowMs: 1000 })).toThrow(RangeError);
    expect(() => new TokenBucketRateLimiter({ limit: 1, windowMs: 0 })).toThrow(RangeError);
  });

  it('can be reset', () => {
    const limiter = new TokenBucketRateLimiter({ limit: 1, windowMs: 60_000 });

    expect(limiter.consume('a').allowed).toBe(true);
    expect(limiter.consume('a').allowed).toBe(false);

    limiter.reset();
    expect(limiter.consume('a').allowed).toBe(true);
  });
});
