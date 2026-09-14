import { computeDigest, decodeDigest, digestsMatch, encodeDigest } from './hmac.js';
import { buildTemplatedPayload, previewPayload, readHeader } from './payload.js';
import { evaluateTimestamp } from './timestamp.js';
import {
  fail,
  pass,
  type Diagnostics,
  type VerificationContext,
  type VerifyResponse,
} from './types.js';

export const STRIPE_SIGNATURE_HEADER = 'stripe-signature';
export const STRIPE_DEFAULT_TOLERANCE_SECONDS = 300;

type StripeHeaderParse =
  | { readonly ok: true; readonly timestamp: string; readonly signatures: readonly string[] }
  | { readonly ok: false; readonly reason: 'MALFORMED' | 'TIMESTAMP_MISSING' };

/**
 * Parses `t=1614556800,v1=abc…,v1=def…`.
 *
 * Multiple `v1` entries are normal: during a secret rotation Stripe signs with both the old and the
 * new secret, and a verifier that only checks the first would reject half the traffic.
 */
export function parseStripeSignatureHeader(value: string): StripeHeaderParse {
  let timestamp: string | undefined;
  const signatures: string[] = [];

  for (const segment of value.split(',')) {
    const trimmed = segment.trim();
    if (trimmed.length === 0) return { ok: false, reason: 'MALFORMED' };

    const separator = trimmed.indexOf('=');
    if (separator <= 0 || separator === trimmed.length - 1) {
      return { ok: false, reason: 'MALFORMED' };
    }

    const key = trimmed.slice(0, separator);
    const element = trimmed.slice(separator + 1);

    if (key === 't') {
      // A second `t` would make the signed payload ambiguous.
      if (timestamp !== undefined) return { ok: false, reason: 'MALFORMED' };
      timestamp = element;
    } else if (key === 'v1') {
      signatures.push(element);
    }
    // Unknown schemes (Stripe's legacy `v0`) are ignored rather than rejected.
  }

  if (signatures.length === 0) return { ok: false, reason: 'MALFORMED' };
  if (timestamp === undefined) return { ok: false, reason: 'TIMESTAMP_MISSING' };

  return { ok: true, timestamp, signatures };
}

export function verifyStripeSignature(
  context: VerificationContext,
  config: { readonly secret: string; readonly toleranceSeconds?: number },
): VerifyResponse {
  const diagnostics: Diagnostics = {
    header: STRIPE_SIGNATURE_HEADER,
    algorithm: 'sha256',
    encoding: 'hex',
  };

  const headerValue = readHeader(context.headers, STRIPE_SIGNATURE_HEADER);
  if (headerValue === undefined) {
    return fail(
      'stripe',
      'HEADER_MISSING',
      `No ${STRIPE_SIGNATURE_HEADER} header was present on this request.`,
      diagnostics,
    );
  }

  const parsed = parseStripeSignatureHeader(headerValue);
  if (!parsed.ok) {
    return parsed.reason === 'TIMESTAMP_MISSING'
      ? fail(
          'stripe',
          'TIMESTAMP_MISSING',
          `The ${STRIPE_SIGNATURE_HEADER} header has no t= element, so the signed payload cannot be reconstructed.`,
          diagnostics,
        )
      : fail(
          'stripe',
          'HEADER_MALFORMED',
          `The ${STRIPE_SIGNATURE_HEADER} header is not a comma-separated list of key=value elements with at least one v1 signature.`,
          diagnostics,
        );
  }

  const tolerance = config.toleranceSeconds ?? STRIPE_DEFAULT_TOLERANCE_SECONDS;
  const reference = context.now ?? new Date();
  const timestamp = evaluateTimestamp(parsed.timestamp, reference, tolerance);

  if (timestamp === null) {
    return fail(
      'stripe',
      'HEADER_MALFORMED',
      'The t= element is not a unix timestamp in seconds.',
      { ...diagnostics, timestamp: parsed.timestamp },
    );
  }

  // Stripe signs `${timestamp}.${body}`.
  const signedPayload = buildTemplatedPayload('{timestamp}.{body}', {
    body: context.rawBody,
    timestamp: parsed.timestamp,
  });
  const expected = computeDigest('sha256', config.secret, signedPayload);

  const matched = parsed.signatures.some((signature) => {
    const provided = decodeDigest(signature, 'hex');
    return provided !== null && digestsMatch(expected, provided);
  });

  Object.assign(diagnostics, {
    timestamp: parsed.timestamp,
    timestampSkewSeconds: String(timestamp.skewSeconds),
    toleranceSeconds: String(tolerance),
    signatureCount: String(parsed.signatures.length),
    signedPayloadPreview: previewPayload(signedPayload),
    computedDigest: encodeDigest(expected, 'hex'),
    // Reported even when the timestamp check fails, because "the digest was fine, your clock was
    // not" is a materially different bug from "your secret is wrong".
    digestMatches: String(matched),
  });

  if (!timestamp.withinTolerance) {
    return fail(
      'stripe',
      'TIMESTAMP_OUT_OF_TOLERANCE',
      `The signed timestamp is ${String(Math.abs(timestamp.skewSeconds))}s from the reference instant, outside the ${String(tolerance)}s tolerance.`,
      diagnostics,
    );
  }

  if (!matched) {
    return fail(
      'stripe',
      'DIGEST_MISMATCH',
      'No v1 signature in the header matches the digest computed from this secret and body.',
      diagnostics,
    );
  }

  return pass('stripe', diagnostics);
}
