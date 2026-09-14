import { createHmac, timingSafeEqual } from 'node:crypto';

import type { DigestEncoding, HmacAlgorithm } from '../contracts/verify.js';

const HEX_PATTERN = /^[0-9a-fA-F]+$/;
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;

export function computeDigest(
  algorithm: HmacAlgorithm,
  secret: string,
  payload: Uint8Array,
): Buffer {
  return createHmac(algorithm, secret).update(payload).digest();
}

export function encodeDigest(digest: Buffer, encoding: DigestEncoding): string {
  return digest.toString(encoding);
}

/**
 * Decodes a signature taken from a header. `Buffer.from` silently discards invalid characters and
 * truncates odd-length hex, which would turn a malformed header into a spurious digest mismatch, so
 * the shape is validated first and a malformed value is reported as such.
 */
export function decodeDigest(value: string, encoding: DigestEncoding): Buffer | null {
  if (value.length === 0) return null;

  if (encoding === 'hex') {
    if (value.length % 2 !== 0 || !HEX_PATTERN.test(value)) return null;
    return Buffer.from(value, 'hex');
  }

  if (!BASE64_PATTERN.test(value)) return null;
  const decoded = Buffer.from(value, 'base64');
  return decoded.length > 0 ? decoded : null;
}

/**
 * Constant-time digest comparison. A length difference is returned early: `timingSafeEqual` throws
 * on mismatched lengths, and a MAC's length is a public property of the algorithm, so leaking it
 * discloses nothing.
 */
export function digestsMatch(expected: Buffer, provided: Buffer): boolean {
  if (expected.length !== provided.length) return false;
  return timingSafeEqual(expected, provided);
}
