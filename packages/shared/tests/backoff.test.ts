import { describe, expect, it } from 'vitest';

import { computeBackoffMs } from '../src/backoff.js';

/** Deterministic "random" so the jitter range can be asserted at both extremes. */
const always = (value: number) => () => value;

describe('computeBackoffMs', () => {
  it('grows exponentially', () => {
    const options = { baseMs: 100, factor: 2, jitter: 0, maxMs: 100_000 };

    expect(computeBackoffMs(1, options)).toBe(100);
    expect(computeBackoffMs(2, options)).toBe(200);
    expect(computeBackoffMs(3, options)).toBe(400);
    expect(computeBackoffMs(4, options)).toBe(800);
  });

  it('is capped', () => {
    const options = { baseMs: 100, factor: 2, jitter: 0, maxMs: 1000 };

    expect(computeBackoffMs(10, options)).toBe(1000);
    expect(computeBackoffMs(100, options)).toBe(1000);
  });

  it('does not overflow after a very long outage', () => {
    // Without capping the exponent, factor^attempt reaches Infinity and Math.min propagates NaN.
    const delay = computeBackoffMs(10_000, { baseMs: 500, maxMs: 30_000, jitter: 0 });

    expect(Number.isFinite(delay)).toBe(true);
    expect(delay).toBe(30_000);
  });

  it('keeps jittered delays inside [half, full] by default', () => {
    const options = { baseMs: 1000, factor: 1, maxMs: 10_000 };

    expect(computeBackoffMs(1, { ...options, random: always(0) })).toBe(500);
    expect(computeBackoffMs(1, { ...options, random: always(1) })).toBe(1000);
    expect(computeBackoffMs(1, { ...options, random: always(0.5) })).toBe(750);
  });

  it('never returns zero, so a recovering server is not hammered instantly', () => {
    // This is why equal jitter is the default rather than full jitter.
    for (let attempt = 1; attempt <= 10; attempt += 1) {
      expect(computeBackoffMs(attempt, { random: always(0) })).toBeGreaterThan(0);
    }
  });

  it('honours full jitter when explicitly asked for', () => {
    expect(computeBackoffMs(1, { baseMs: 1000, jitter: 1, random: always(0) })).toBe(1);
    expect(computeBackoffMs(1, { baseMs: 1000, jitter: 1, random: always(1) })).toBe(1000);
  });

  it('clamps an out-of-range jitter instead of producing nonsense', () => {
    expect(computeBackoffMs(1, { baseMs: 1000, jitter: 5, random: always(1) })).toBe(1000);
    expect(computeBackoffMs(1, { baseMs: 1000, jitter: -5, random: always(0) })).toBe(1000);
  });

  it('rejects an invalid attempt number', () => {
    expect(() => computeBackoffMs(0)).toThrow(RangeError);
    expect(() => computeBackoffMs(-1)).toThrow(RangeError);
    expect(() => computeBackoffMs(Number.NaN)).toThrow(RangeError);
  });
});
