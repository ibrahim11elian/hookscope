import { describe, expect, it } from 'vitest';

import { extractBearerToken } from '../src/http/middleware/auth.js';
import {
  generateCapabilityToken,
  generateId,
  generateIngestKey,
  hashToken,
  tokenMatchesHash,
} from '../src/security/tokens.js';

const URL_SAFE = /^[A-Za-z0-9_-]+$/;

describe('identifier generation', () => {
  it('produces URL-safe ids that fit the 24-character column', () => {
    const id = generateId();

    expect(id).toMatch(URL_SAFE);
    expect(id).toHaveLength(22);
    expect(id.length).toBeLessThanOrEqual(24);
  });

  it('produces an ingest key above the 128-bit floor and inside the column', () => {
    const key = generateIngestKey();

    expect(key).toMatch(URL_SAFE);
    // 20 random bytes = 160 bits, encoded as 27 base64url characters.
    expect(key).toHaveLength(27);
    expect(key.length).toBeLessThanOrEqual(32);
  });

  it('produces a 256-bit capability token', () => {
    const token = generateCapabilityToken();

    expect(token).toMatch(URL_SAFE);
    expect(token).toHaveLength(43);
    // The contract requires at least 32 characters.
    expect(token.length).toBeGreaterThanOrEqual(32);
  });

  it('does not repeat itself across many draws', () => {
    const ids = new Set(Array.from({ length: 2000 }, () => generateId()));
    const keys = new Set(Array.from({ length: 2000 }, () => generateIngestKey()));
    const tokens = new Set(Array.from({ length: 2000 }, () => generateCapabilityToken()));

    expect(ids.size).toBe(2000);
    expect(keys.size).toBe(2000);
    expect(tokens.size).toBe(2000);
  });
});

describe('token hashing', () => {
  it('produces a 64-character hex digest matching the CHAR(64) column', () => {
    expect(hashToken('whatever')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('is deterministic', () => {
    expect(hashToken('same')).toBe(hashToken('same'));
    expect(hashToken('same')).not.toBe(hashToken('different'));
  });

  it('accepts a matching token', () => {
    const token = generateCapabilityToken();
    expect(tokenMatchesHash(token, hashToken(token))).toBe(true);
  });

  it('rejects a non-matching token', () => {
    const token = generateCapabilityToken();
    expect(tokenMatchesHash(generateCapabilityToken(), hashToken(token))).toBe(false);
  });

  it('rejects a token differing only in the last character', () => {
    const token = generateCapabilityToken();
    const tampered = `${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`;

    expect(tokenMatchesHash(tampered, hashToken(token))).toBe(false);
  });

  it('tolerates a blank-padded hash, as PostgreSQL CHAR(64) can return', () => {
    const token = generateCapabilityToken();
    expect(tokenMatchesHash(token, `${hashToken(token)}   `)).toBe(true);
  });

  it('returns false rather than throwing on a malformed stored hash', () => {
    expect(tokenMatchesHash('anything', 'too-short')).toBe(false);
    expect(tokenMatchesHash('anything', '')).toBe(false);
  });
});

describe('extractBearerToken', () => {
  it('reads a well-formed header', () => {
    expect(extractBearerToken('Bearer abc123_-')).toBe('abc123_-');
  });

  it('accepts any capitalisation of the scheme and extra spacing', () => {
    expect(extractBearerToken('bearer abc123')).toBe('abc123');
    expect(extractBearerToken('BEARER abc123')).toBe('abc123');
    expect(extractBearerToken('Bearer    abc123')).toBe('abc123');
    expect(extractBearerToken('  Bearer abc123  ')).toBe('abc123');
  });

  it('takes the first value of a repeated header', () => {
    expect(extractBearerToken(['Bearer first', 'Bearer second'])).toBe('first');
  });

  it.each([
    ['absent', undefined],
    ['empty', ''],
    ['no scheme', 'abc123'],
    ['wrong scheme', 'Basic abc123'],
    ['no token', 'Bearer '],
    ['token with a space', 'Bearer abc 123'],
    ['token with a quote', 'Bearer abc"123'],
  ])('returns null for a %s header', (_label, header) => {
    expect(extractBearerToken(header)).toBeNull();
  });
});
