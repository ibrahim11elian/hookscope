/**
 * Keyset pagination cursors.
 *
 * The cursor carries the `seq` of the last row the client has seen. `seq` is a per-inbox
 * `BIGSERIAL`, so it is strictly increasing and never ties — which is exactly what keyset
 * pagination needs and what a timestamp cannot guarantee (two requests captured in the same
 * millisecond would tie and silently drop or duplicate a row).
 *
 * It is encoded so callers treat it as opaque and do not build their own, which keeps the storage
 * detail behind the API. This is obfuscation for coupling reasons, not a security control: the
 * value is trivially decodable and carries nothing secret.
 */

import { base64UrlToString, stringToBase64Url } from './base64url.js';
import { AppError } from './errors.js';
import { LIMITS } from './constants.js';

const CURSOR_PREFIX = 'hs1';
const SEQ_PATTERN = /^\d{1,19}$/;
export const MAX_SEQ = 9_223_372_036_854_775_807n; // PostgreSQL bigint upper bound.

export function encodeCursor(seq: bigint): string {
  if (seq < 0n) {
    throw new RangeError(`Cursor sequence must be non-negative, received ${seq.toString()}`);
  }
  if (seq > MAX_SEQ) {
    throw new RangeError(`Cursor sequence exceeds bigint range: ${seq.toString()}`);
  }
  return stringToBase64Url(`${CURSOR_PREFIX}.${seq.toString()}`);
}

/**
 * Decodes a client-supplied cursor. Every failure mode collapses to one client-visible validation
 * error: a malformed cursor is a bad request, and distinguishing *how* it was malformed would only
 * help someone probing the format.
 */
export function decodeCursor(cursor: string): bigint {
  if (cursor.length === 0 || cursor.length > LIMITS.cursorMaxLength) {
    throw AppError.validationFailed('Malformed pagination cursor.', [
      { path: 'cursor', message: 'Cursor is empty or too long.' },
    ]);
  }

  let decoded: string;
  try {
    decoded = base64UrlToString(cursor);
  } catch {
    throw AppError.validationFailed('Malformed pagination cursor.', [
      { path: 'cursor', message: 'Cursor is not valid base64url.' },
    ]);
  }

  const separatorIndex = decoded.indexOf('.');
  const prefix = decoded.slice(0, separatorIndex);
  const rawSeq = decoded.slice(separatorIndex + 1);

  if (separatorIndex === -1 || prefix !== CURSOR_PREFIX || !SEQ_PATTERN.test(rawSeq)) {
    throw AppError.validationFailed('Malformed pagination cursor.', [
      { path: 'cursor', message: 'Cursor payload is not recognised.' },
    ]);
  }

  const seq = BigInt(rawSeq);
  if (seq > MAX_SEQ) {
    throw AppError.validationFailed('Malformed pagination cursor.', [
      { path: 'cursor', message: 'Cursor sequence is out of range.' },
    ]);
  }

  return seq;
}
