import { describe, expect, it } from 'vitest';

import { stringToBase64Url } from '../src/base64url.js';
import { decodeCursor, encodeCursor } from '../src/cursor.js';
import { AppError, ERROR_CODES } from '../src/errors.js';

const MAX_BIGINT = 9_223_372_036_854_775_807n;

describe('cursor', () => {
  it('round-trips sequence values', () => {
    for (const seq of [0n, 1n, 42n, 999_999n, MAX_BIGINT]) {
      expect(decodeCursor(encodeCursor(seq))).toBe(seq);
    }
  });

  it('produces an opaque token that does not leak the raw sequence', () => {
    const cursor = encodeCursor(1428n);
    expect(cursor).not.toContain('1428');
    expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it('refuses to encode a negative sequence', () => {
    expect(() => encodeCursor(-1n)).toThrow(RangeError);
  });

  it('refuses to encode beyond the bigint range', () => {
    expect(() => encodeCursor(MAX_BIGINT + 1n)).toThrow(RangeError);
  });

  it.each([
    ['empty', ''],
    ['not base64url', 'not*valid'],
    ['missing separator', stringToBase64Url('hs1')],
    ['wrong prefix', stringToBase64Url('hs2.10')],
    ['non-numeric sequence', stringToBase64Url('hs1.abc')],
    ['negative sequence', stringToBase64Url('hs1.-5')],
    ['sequence out of range', stringToBase64Url('hs1.9223372036854775808')],
    ['too long', 'a'.repeat(129)],
  ])('rejects a %s cursor as a validation failure', (_label, cursor) => {
    let thrown: unknown;
    try {
      decodeCursor(cursor);
    } catch (error: unknown) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(AppError);
    const appError = thrown as AppError;
    expect(appError.code).toBe(ERROR_CODES.VALIDATION_FAILED);
    expect(appError.httpStatus).toBe(400);
    // Every malformed cursor collapses to the same client-visible message.
    expect(appError.message).toBe('Malformed pagination cursor.');
  });
});
