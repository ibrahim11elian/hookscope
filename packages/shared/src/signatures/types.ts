import type {
  SignatureScheme,
  VerificationFailureReason,
  VerifyResponse,
} from '../contracts/verify.js';

/**
 * Header values as captured: names already lower-cased, values either a single string or, for
 * headers the provider repeated, an array.
 */
export type HeaderLookup = Readonly<Record<string, string | readonly string[] | undefined>>;

export interface VerificationContext {
  /**
   * The exact bytes the provider signed. Anything that re-serialises the body (a JSON parse and
   * stringify round trip, for instance) changes whitespace and key order and breaks verification —
   * which is why the capture path persists raw bytes.
   */
  readonly rawBody: Uint8Array;
  readonly headers: HeaderLookup;
  /**
   * The instant to evaluate timestamp tolerance against. The API passes the captured request's
   * `receivedAt`, not wall-clock now: a webhook inspected an hour after delivery was still
   * perfectly timely when it arrived, and comparing against the present would report every stored
   * request as expired.
   */
  readonly now?: Date;
}

/** Non-sensitive facts about the comparison. Never contains the signing secret. */
export type Diagnostics = Record<string, string>;

export type { SignatureScheme, VerificationFailureReason, VerifyResponse };

export function pass(scheme: SignatureScheme, diagnostics: Diagnostics): VerifyResponse {
  return { valid: true, scheme, diagnostics };
}

export function fail(
  scheme: SignatureScheme,
  reason: VerificationFailureReason,
  message: string,
  diagnostics: Diagnostics,
): VerifyResponse {
  return { valid: false, scheme, reason, message, diagnostics };
}
