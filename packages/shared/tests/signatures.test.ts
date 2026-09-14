import { describe, expect, it } from 'vitest';

import { AppError } from '../src/errors.js';
import { verifyRequestSchema } from '../src/contracts/verify.js';
import { verifySignature } from '../src/signatures/verify.js';
import { parseStripeSignatureHeader } from '../src/signatures/stripe.js';
import { decodeDigest, digestsMatch, computeDigest } from '../src/signatures/hmac.js';
import { buildTemplatedPayload, readHeader, previewPayload } from '../src/signatures/payload.js';
import { evaluateTimestamp } from '../src/signatures/timestamp.js';
import type { VerificationContext } from '../src/signatures/types.js';

const encoder = new TextEncoder();
const bytes = (value: string): Uint8Array => encoder.encode(value);

/**
 * Fixed vectors computed with node:crypto and, for the GitHub case, cross-checked against the
 * digest published in GitHub's webhook documentation for the secret/payload pair below.
 */
const GITHUB_SECRET = "It's a Secret to Everybody";
const GITHUB_BODY = 'Hello, World!';
const GITHUB_SHA256 = '757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17';
const GITHUB_SHA1 = '01dc10d0c83e72ed246219cdd91669667fe2ca59';

const STRIPE_SECRET = 'whsec_test_secret';
const STRIPE_ROTATED_SECRET = 'whsec_rotated_secret';
const STRIPE_BODY = '{"id":"evt_1","type":"payment_intent.succeeded"}';
const STRIPE_TIMESTAMP = '1614556800';
const STRIPE_V1 = '1411ab71e1a1905be0101b7223f81a87e940f160fef5d9cc1d7117eda7929458';
const STRIPE_V1_ROTATED = 'fff186f5a2b3bfc7ebbd5b9ae3f1336e659d58485d69f72d39c8983a11f79516';

const GENERIC_SECRET = 'topsecret';
const GENERIC_HEX_SHA256 = 'e0789120a1871d4c7a0c6e449c929a554e857336f32be354d946e78f5a73c1b5';
const GENERIC_B64_SHA512 =
  'Oj/aKGdDFuMwXVREdReJBWUMa+6a/Do9B69PBERXbgEleVMUOGyYHuBvaMqSCRUJYsVM69eKKCApx8vRCWlZMQ==';

/** The instant the Stripe fixture was "delivered": tolerance is evaluated against this. */
const STRIPE_RECEIVED_AT = new Date(Number(STRIPE_TIMESTAMP) * 1000);

function stripeContext(overrides?: Partial<VerificationContext>): VerificationContext {
  return {
    rawBody: bytes(STRIPE_BODY),
    headers: { 'stripe-signature': `t=${STRIPE_TIMESTAMP},v1=${STRIPE_V1}` },
    now: STRIPE_RECEIVED_AT,
    ...overrides,
  };
}

describe('verifySignature — github', () => {
  const request = verifyRequestSchema.parse({ scheme: 'github', secret: GITHUB_SECRET });

  it('accepts the documented sha256 vector', () => {
    const result = verifySignature(request, {
      rawBody: bytes(GITHUB_BODY),
      headers: { 'x-hub-signature-256': `sha256=${GITHUB_SHA256}` },
    });

    expect(result.valid).toBe(true);
    expect(result.diagnostics.computedDigest).toBe(GITHUB_SHA256);
    expect(result.diagnostics.header).toBe('x-hub-signature-256');
  });

  it('reads the legacy header when sha1 is requested', () => {
    const sha1Request = verifyRequestSchema.parse({
      scheme: 'github',
      secret: GITHUB_SECRET,
      algorithm: 'sha1',
    });

    const result = verifySignature(sha1Request, {
      rawBody: bytes(GITHUB_BODY),
      headers: { 'x-hub-signature': `sha1=${GITHUB_SHA1}` },
    });

    expect(result.valid).toBe(true);
    expect(result.diagnostics.header).toBe('x-hub-signature');
  });

  it('is case-insensitive about the header name', () => {
    const result = verifySignature(request, {
      rawBody: bytes(GITHUB_BODY),
      headers: { 'x-hub-signature-256': `sha256=${GITHUB_SHA256.toUpperCase()}` },
    });

    expect(result.valid).toBe(true);
  });

  it('reports a missing header rather than a mismatch', () => {
    const result = verifySignature(request, { rawBody: bytes(GITHUB_BODY), headers: {} });

    expect(result).toMatchObject({ valid: false, reason: 'HEADER_MISSING' });
  });

  it('reports a missing algorithm prefix as malformed', () => {
    const result = verifySignature(request, {
      rawBody: bytes(GITHUB_BODY),
      headers: { 'x-hub-signature-256': GITHUB_SHA256 },
    });

    expect(result).toMatchObject({ valid: false, reason: 'HEADER_MALFORMED' });
  });

  it('reports a non-hex digest as malformed, not as a mismatch', () => {
    const result = verifySignature(request, {
      rawBody: bytes(GITHUB_BODY),
      headers: { 'x-hub-signature-256': 'sha256=zzzz' },
    });

    expect(result).toMatchObject({ valid: false, reason: 'HEADER_MALFORMED' });
  });

  it('reports a digest mismatch when the body was altered', () => {
    const result = verifySignature(request, {
      rawBody: bytes('Hello, World?'),
      headers: { 'x-hub-signature-256': `sha256=${GITHUB_SHA256}` },
    });

    expect(result).toMatchObject({ valid: false, reason: 'DIGEST_MISMATCH' });
    expect(result.diagnostics.providedSignature).toBe(GITHUB_SHA256);
    expect(result.diagnostics.computedDigest).not.toBe(GITHUB_SHA256);
  });

  it('reports a digest mismatch when the secret is wrong', () => {
    const wrongSecret = verifyRequestSchema.parse({ scheme: 'github', secret: 'nope' });
    const result = verifySignature(wrongSecret, {
      rawBody: bytes(GITHUB_BODY),
      headers: { 'x-hub-signature-256': `sha256=${GITHUB_SHA256}` },
    });

    expect(result).toMatchObject({ valid: false, reason: 'DIGEST_MISMATCH' });
  });

  it('verifies a binary body byte-for-byte', () => {
    const binary = Uint8Array.from([0x00, 0x01, 0x02, 0xfd, 0xfe, 0xff]);
    const digest = computeDigest('sha256', GENERIC_SECRET, binary).toString('hex');
    expect(digest).toBe('0ec96f984ae8758d72d66307aa6c3119dd1ad73cde32bf63f4ef8a0b5bfb7341');

    const result = verifySignature(
      verifyRequestSchema.parse({ scheme: 'github', secret: GENERIC_SECRET }),
      { rawBody: binary, headers: { 'x-hub-signature-256': `sha256=${digest}` } },
    );

    expect(result.valid).toBe(true);
  });
});

describe('verifySignature — stripe', () => {
  const request = verifyRequestSchema.parse({ scheme: 'stripe', secret: STRIPE_SECRET });

  it('accepts a signature over the timestamped payload', () => {
    const result = verifySignature(request, stripeContext());

    expect(result.valid).toBe(true);
    expect(result.diagnostics.signedPayloadPreview).toContain(`${STRIPE_TIMESTAMP}.`);
    expect(result.diagnostics.toleranceSeconds).toBe('300');
  });

  it('accepts any listed signature, so secret rotation does not break verification', () => {
    const rotated = verifyRequestSchema.parse({
      scheme: 'stripe',
      secret: STRIPE_ROTATED_SECRET,
    });

    const context = stripeContext({
      headers: {
        'stripe-signature': `t=${STRIPE_TIMESTAMP},v1=${STRIPE_V1},v1=${STRIPE_V1_ROTATED}`,
      },
    });

    expect(verifySignature(request, context).valid).toBe(true);
    expect(verifySignature(rotated, context).valid).toBe(true);
    expect(verifySignature(rotated, context).diagnostics.signatureCount).toBe('2');
  });

  it('ignores unknown scheme elements such as the legacy v0', () => {
    const result = verifySignature(
      request,
      stripeContext({
        headers: { 'stripe-signature': `t=${STRIPE_TIMESTAMP},v0=deadbeef,v1=${STRIPE_V1}` },
      }),
    );

    expect(result.valid).toBe(true);
  });

  it('evaluates tolerance against the supplied instant, not wall-clock now', () => {
    // Without an explicit reference instant this 2021 fixture would always be "expired"; the API
    // passes the captured receivedAt for exactly this reason.
    const withDefaultNow = verifySignature(request, {
      rawBody: bytes(STRIPE_BODY),
      headers: { 'stripe-signature': `t=${STRIPE_TIMESTAMP},v1=${STRIPE_V1}` },
    });
    expect(withDefaultNow).toMatchObject({ valid: false, reason: 'TIMESTAMP_OUT_OF_TOLERANCE' });

    expect(verifySignature(request, stripeContext()).valid).toBe(true);
  });

  it('still reports whether the digest matched when the timestamp is out of tolerance', () => {
    const result = verifySignature(
      request,
      stripeContext({ now: new Date((Number(STRIPE_TIMESTAMP) + 3600) * 1000) }),
    );

    expect(result).toMatchObject({ valid: false, reason: 'TIMESTAMP_OUT_OF_TOLERANCE' });
    expect(result.diagnostics.digestMatches).toBe('true');
    expect(result.diagnostics.timestampSkewSeconds).toBe('3600');
  });

  it('flags a provider clock running ahead as well as behind', () => {
    const result = verifySignature(
      request,
      stripeContext({ now: new Date((Number(STRIPE_TIMESTAMP) - 3600) * 1000) }),
    );

    expect(result).toMatchObject({ valid: false, reason: 'TIMESTAMP_OUT_OF_TOLERANCE' });
    expect(result.diagnostics.timestampSkewSeconds).toBe('-3600');
  });

  it('honours a widened tolerance', () => {
    const tolerant = verifyRequestSchema.parse({
      scheme: 'stripe',
      secret: STRIPE_SECRET,
      toleranceSeconds: 7200,
    });

    const result = verifySignature(
      tolerant,
      stripeContext({ now: new Date((Number(STRIPE_TIMESTAMP) + 3600) * 1000) }),
    );

    expect(result.valid).toBe(true);
  });

  it('reports a missing header', () => {
    const result = verifySignature(request, stripeContext({ headers: {} }));
    expect(result).toMatchObject({ valid: false, reason: 'HEADER_MISSING' });
  });

  it('reports a header with no t= element as a missing timestamp', () => {
    const result = verifySignature(
      request,
      stripeContext({ headers: { 'stripe-signature': `v1=${STRIPE_V1}` } }),
    );

    expect(result).toMatchObject({ valid: false, reason: 'TIMESTAMP_MISSING' });
  });

  it('reports a non-numeric timestamp as malformed', () => {
    const result = verifySignature(
      request,
      stripeContext({ headers: { 'stripe-signature': `t=yesterday,v1=${STRIPE_V1}` } }),
    );

    expect(result).toMatchObject({ valid: false, reason: 'HEADER_MALFORMED' });
  });

  it('reports a digest mismatch for a tampered body', () => {
    const result = verifySignature(
      request,
      stripeContext({ rawBody: bytes(STRIPE_BODY.replace('evt_1', 'evt_2')) }),
    );

    expect(result).toMatchObject({ valid: false, reason: 'DIGEST_MISMATCH' });
    expect(result.diagnostics.digestMatches).toBe('false');
  });
});

describe('parseStripeSignatureHeader', () => {
  it('rejects a header with no v1 element', () => {
    expect(parseStripeSignatureHeader('t=1614556800')).toEqual({
      ok: false,
      reason: 'MALFORMED',
    });
  });

  it('rejects duplicate timestamps, which would make the payload ambiguous', () => {
    expect(parseStripeSignatureHeader('t=1,t=2,v1=abcd')).toEqual({
      ok: false,
      reason: 'MALFORMED',
    });
  });

  it.each(['', 'garbage', 't=,v1=abcd', '=1,v1=abcd', 't=1,v1='])('rejects %o', (headerValue) => {
    expect(parseStripeSignatureHeader(headerValue).ok).toBe(false);
  });

  it('tolerates whitespace between elements', () => {
    expect(parseStripeSignatureHeader('t=1614556800, v1=abcd')).toEqual({
      ok: true,
      timestamp: '1614556800',
      signatures: ['abcd'],
    });
  });
});

describe('verifySignature — generic', () => {
  it('defaults to hex sha256 over the bare body', () => {
    const request = verifyRequestSchema.parse({
      scheme: 'generic',
      secret: GENERIC_SECRET,
      options: { headerName: 'X-Signature' },
    });

    const result = verifySignature(request, {
      rawBody: bytes(STRIPE_BODY),
      headers: { 'x-signature': GENERIC_HEX_SHA256 },
    });

    expect(result.valid).toBe(true);
    expect(result.diagnostics.algorithm).toBe('sha256');
    expect(result.diagnostics.encoding).toBe('hex');
  });

  it('supports base64 sha512 with a timestamped payload template', () => {
    const request = verifyRequestSchema.parse({
      scheme: 'generic',
      secret: GENERIC_SECRET,
      options: {
        headerName: 'X-Signature',
        algorithm: 'sha512',
        encoding: 'base64',
        payloadTemplate: '{timestamp}|{body}',
        timestampHeaderName: 'X-Timestamp',
        toleranceSeconds: 300,
      },
    });

    const result = verifySignature(request, {
      rawBody: bytes(STRIPE_BODY),
      headers: { 'x-signature': GENERIC_B64_SHA512, 'x-timestamp': STRIPE_TIMESTAMP },
      now: STRIPE_RECEIVED_AT,
    });

    expect(result.valid).toBe(true);
    expect(result.diagnostics.timestampSkewSeconds).toBe('0');
  });

  it('strips a configured prefix', () => {
    const request = verifyRequestSchema.parse({
      scheme: 'generic',
      secret: GENERIC_SECRET,
      options: { headerName: 'X-Signature', prefix: 'v1=' },
    });

    const result = verifySignature(request, {
      rawBody: bytes(STRIPE_BODY),
      headers: { 'x-signature': `v1=${GENERIC_HEX_SHA256}` },
    });

    expect(result.valid).toBe(true);
  });

  it('reports a missing prefix as malformed', () => {
    const request = verifyRequestSchema.parse({
      scheme: 'generic',
      secret: GENERIC_SECRET,
      options: { headerName: 'X-Signature', prefix: 'v1=' },
    });

    const result = verifySignature(request, {
      rawBody: bytes(STRIPE_BODY),
      headers: { 'x-signature': GENERIC_HEX_SHA256 },
    });

    expect(result).toMatchObject({ valid: false, reason: 'HEADER_MALFORMED' });
  });

  it('reports a template needing a timestamp with no timestamp header configured', () => {
    const request = verifyRequestSchema.parse({
      scheme: 'generic',
      secret: GENERIC_SECRET,
      options: { headerName: 'X-Signature', payloadTemplate: '{timestamp}.{body}' },
    });

    const result = verifySignature(request, {
      rawBody: bytes(STRIPE_BODY),
      headers: { 'x-signature': GENERIC_HEX_SHA256 },
    });

    expect(result).toMatchObject({ valid: false, reason: 'TIMESTAMP_MISSING' });
  });

  it('reports an absent timestamp header', () => {
    const request = verifyRequestSchema.parse({
      scheme: 'generic',
      secret: GENERIC_SECRET,
      options: {
        headerName: 'X-Signature',
        payloadTemplate: '{timestamp}.{body}',
        timestampHeaderName: 'X-Timestamp',
      },
    });

    const result = verifySignature(request, {
      rawBody: bytes(STRIPE_BODY),
      headers: { 'x-signature': GENERIC_HEX_SHA256 },
    });

    expect(result).toMatchObject({ valid: false, reason: 'TIMESTAMP_MISSING' });
  });

  it('reports an unsupported algorithm', () => {
    // Bypasses the schema deliberately: the guard exists so a hand-built call cannot reach
    // node:crypto with an arbitrary algorithm name.
    const result = verifySignature(
      {
        scheme: 'generic',
        secret: GENERIC_SECRET,
        options: {
          headerName: 'x-signature',
          algorithm: 'md5' as 'sha256',
          encoding: 'hex',
          payloadTemplate: '{body}',
        },
      },
      { rawBody: bytes(STRIPE_BODY), headers: { 'x-signature': GENERIC_HEX_SHA256 } },
    );

    expect(result).toMatchObject({ valid: false, reason: 'UNSUPPORTED_ALGORITHM' });
  });

  it('reports a value that is not valid base64 as malformed', () => {
    const request = verifyRequestSchema.parse({
      scheme: 'generic',
      secret: GENERIC_SECRET,
      options: { headerName: 'X-Signature', encoding: 'base64' },
    });

    const result = verifySignature(request, {
      rawBody: bytes(STRIPE_BODY),
      headers: { 'x-signature': 'not*base64' },
    });

    expect(result).toMatchObject({ valid: false, reason: 'HEADER_MALFORMED' });
  });

  it('reports a stale timestamp', () => {
    const request = verifyRequestSchema.parse({
      scheme: 'generic',
      secret: GENERIC_SECRET,
      options: {
        headerName: 'X-Signature',
        algorithm: 'sha512',
        encoding: 'base64',
        payloadTemplate: '{timestamp}|{body}',
        timestampHeaderName: 'X-Timestamp',
        toleranceSeconds: 60,
      },
    });

    const result = verifySignature(request, {
      rawBody: bytes(STRIPE_BODY),
      headers: { 'x-signature': GENERIC_B64_SHA512, 'x-timestamp': STRIPE_TIMESTAMP },
      now: new Date((Number(STRIPE_TIMESTAMP) + 600) * 1000),
    });

    expect(result).toMatchObject({ valid: false, reason: 'TIMESTAMP_OUT_OF_TOLERANCE' });
    expect(result.diagnostics.digestMatches).toBe('true');
  });

  it('skips the tolerance check when the template has no timestamp', () => {
    const request = verifyRequestSchema.parse({
      scheme: 'generic',
      secret: GENERIC_SECRET,
      options: { headerName: 'X-Signature', toleranceSeconds: 1 },
    });

    const result = verifySignature(request, {
      rawBody: bytes(STRIPE_BODY),
      headers: { 'x-signature': GENERIC_HEX_SHA256 },
      now: new Date('2030-01-01T00:00:00.000Z'),
    });

    expect(result.valid).toBe(true);
  });
});

describe('hmac helpers', () => {
  it('rejects odd-length hex instead of silently truncating it', () => {
    expect(decodeDigest('abc', 'hex')).toBeNull();
    expect(decodeDigest('abcd', 'hex')).not.toBeNull();
  });

  it('rejects hex containing non-hex characters', () => {
    expect(decodeDigest('abcg', 'hex')).toBeNull();
  });

  it('rejects an empty digest', () => {
    expect(decodeDigest('', 'hex')).toBeNull();
    expect(decodeDigest('', 'base64')).toBeNull();
  });

  it('treats a length mismatch as a non-match without throwing', () => {
    const a = Buffer.from('aabb', 'hex');
    const b = Buffer.from('aabbcc', 'hex');
    expect(digestsMatch(a, b)).toBe(false);
    expect(digestsMatch(a, Buffer.from('aabb', 'hex'))).toBe(true);
  });
});

describe('payload helpers', () => {
  it('takes the first value of a repeated header', () => {
    expect(readHeader({ 'x-signature': ['first', 'second'] }, 'X-Signature')).toBe('first');
    expect(readHeader({}, 'x-missing')).toBeUndefined();
  });

  it('splices a binary body into a template without a UTF-8 round trip', () => {
    const body = Uint8Array.from([0xff, 0x00, 0xfe]);
    const payload = buildTemplatedPayload('a{body}b', { body });

    expect(Array.from(payload)).toEqual([0x61, 0xff, 0x00, 0xfe, 0x62]);
  });

  it('rejects an unknown placeholder as a configuration error', () => {
    expect(() => buildTemplatedPayload('{nonce}{body}', { body: bytes('x') })).toThrow(AppError);
  });

  it('requires a timestamp when the template asks for one', () => {
    expect(() => buildTemplatedPayload('{timestamp}.{body}', { body: bytes('x') })).toThrow(
      AppError,
    );
  });

  it('truncates a long preview', () => {
    expect(previewPayload(bytes('x'.repeat(200)))).toHaveLength(81);
    expect(previewPayload(bytes('short'))).toBe('short');
  });
});

describe('evaluateTimestamp', () => {
  it('returns null for a non-numeric value', () => {
    expect(evaluateTimestamp('nope', new Date(), 300)).toBeNull();
    expect(evaluateTimestamp('', new Date(), 300)).toBeNull();
  });

  it('accepts everything when no tolerance is configured', () => {
    const evaluation = evaluateTimestamp('0', new Date('2030-01-01T00:00:00Z'), undefined);
    expect(evaluation?.withinTolerance).toBe(true);
  });

  it('treats the boundary as inside the window', () => {
    const reference = new Date(1_614_556_800_000 + 300_000);
    expect(evaluateTimestamp('1614556800', reference, 300)?.withinTolerance).toBe(true);
    expect(
      evaluateTimestamp('1614556800', new Date(reference.getTime() + 1000), 300)?.withinTolerance,
    ).toBe(false);
  });
});
