import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

import { bytesToBase64Url } from '@hookscope/shared';

/**
 * Identifier and secret generation.
 *
 * Everything here comes from `randomBytes`, never `Math.random`: an ingest key that can be guessed
 * lets a stranger post into someone's inbox, and a guessable capability token lets them read the
 * payloads. Values are base64url so they are safe in a URL path without escaping.
 */

/** 128 bits, 22 characters. Fits the VarChar(24) identifier columns. */
const ID_BYTES = 16;

/** 160 bits, 27 characters. Comfortably above the 128-bit floor the requirements set. */
const INGEST_KEY_BYTES = 20;

/** 256 bits, 43 characters. */
const TOKEN_BYTES = 32;

export function generateId(): string {
  return bytesToBase64Url(randomBytes(ID_BYTES));
}

export function generateIngestKey(): string {
  return bytesToBase64Url(randomBytes(INGEST_KEY_BYTES));
}

export function generateCapabilityToken(): string {
  return bytesToBase64Url(randomBytes(TOKEN_BYTES));
}

/**
 * SHA-256 hex, matching the CHAR(64) column.
 *
 * A plain hash is the right primitive here, not a password KDF: the token is 256 bits of uniform
 * randomness, so there is no dictionary to attack and nothing for a slow hash to buy. What matters is
 * that a database dump does not hand out working credentials.
 */
export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/**
 * Compares a presented token against a stored hash in constant time.
 *
 * Hashing first means both sides are always 64 hex characters, so the comparison never short-circuits
 * on a length difference and cannot leak a prefix through timing.
 */
export function tokenMatchesHash(presentedToken: string, storedHash: string): boolean {
  // CHAR(64) is blank-padded in PostgreSQL; trim so a padded read still compares correctly.
  const stored = Buffer.from(storedHash.trim(), 'utf8');
  const presented = Buffer.from(hashToken(presentedToken), 'utf8');

  if (stored.length !== presented.length) return false;
  return timingSafeEqual(stored, presented);
}
