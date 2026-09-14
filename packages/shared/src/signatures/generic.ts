import type { GenericSignatureOptions } from '../contracts/verify.js';
import { computeDigest, decodeDigest, digestsMatch, encodeDigest } from './hmac.js';
import {
  buildTemplatedPayload,
  previewPayload,
  readHeader,
  templateUsesTimestamp,
} from './payload.js';
import { evaluateTimestamp } from './timestamp.js';
import {
  fail,
  pass,
  type Diagnostics,
  type VerificationContext,
  type VerifyResponse,
} from './types.js';

const SUPPORTED_ALGORITHMS = new Set(['sha1', 'sha256', 'sha512']);

/**
 * A configurable HMAC scheme, so a provider Hookscope has never heard of can still be verified
 * without shipping a new release: the caller describes the header, the algorithm, the encoding, an
 * optional prefix, and the shape of the signed payload.
 */
export function verifyGenericSignature(
  context: VerificationContext,
  config: { readonly secret: string; readonly options: GenericSignatureOptions },
): VerifyResponse {
  const { options } = config;
  const headerName = options.headerName.toLowerCase();

  const diagnostics: Diagnostics = {
    header: headerName,
    algorithm: options.algorithm,
    encoding: options.encoding,
    payloadTemplate: options.payloadTemplate,
  };

  if (!SUPPORTED_ALGORITHMS.has(options.algorithm)) {
    return fail(
      'generic',
      'UNSUPPORTED_ALGORITHM',
      `Algorithm "${options.algorithm}" is not supported.`,
      diagnostics,
    );
  }

  const headerValue = readHeader(context.headers, headerName);
  if (headerValue === undefined) {
    return fail(
      'generic',
      'HEADER_MISSING',
      `No ${headerName} header was present on this request.`,
      diagnostics,
    );
  }

  let signatureText = headerValue.trim();
  if (options.prefix !== undefined && options.prefix.length > 0) {
    diagnostics.expectedPrefix = options.prefix;
    if (!signatureText.startsWith(options.prefix)) {
      return fail(
        'generic',
        'HEADER_MALFORMED',
        `The ${headerName} header must start with "${options.prefix}".`,
        { ...diagnostics, providedSignature: signatureText.slice(0, 128) },
      );
    }
    signatureText = signatureText.slice(options.prefix.length);
  }

  const provided = decodeDigest(signatureText, options.encoding);
  if (provided === null) {
    return fail(
      'generic',
      'HEADER_MALFORMED',
      `The ${headerName} value is not valid ${options.encoding}.`,
      { ...diagnostics, providedSignature: signatureText.slice(0, 128) },
    );
  }

  let timestampValue: string | undefined;
  if (templateUsesTimestamp(options.payloadTemplate)) {
    if (options.timestampHeaderName === undefined) {
      return fail(
        'generic',
        'TIMESTAMP_MISSING',
        'The payload template references {timestamp} but no timestampHeaderName was configured.',
        diagnostics,
      );
    }

    const timestampHeader = options.timestampHeaderName.toLowerCase();
    diagnostics.timestampHeader = timestampHeader;
    timestampValue = readHeader(context.headers, timestampHeader);

    if (timestampValue === undefined) {
      return fail(
        'generic',
        'TIMESTAMP_MISSING',
        `No ${timestampHeader} header was present, so the signed payload cannot be reconstructed.`,
        diagnostics,
      );
    }
  }

  const signedPayload = buildTemplatedPayload(options.payloadTemplate, {
    body: context.rawBody,
    ...(timestampValue !== undefined ? { timestamp: timestampValue } : {}),
  });

  const expected = computeDigest(options.algorithm, config.secret, signedPayload);
  const matched = digestsMatch(expected, provided);

  Object.assign(diagnostics, {
    providedSignature: signatureText.slice(0, 128),
    computedDigest: encodeDigest(expected, options.encoding),
    signedPayloadPreview: previewPayload(signedPayload),
    digestMatches: String(matched),
  });

  if (timestampValue !== undefined) {
    const evaluation = evaluateTimestamp(
      timestampValue,
      context.now ?? new Date(),
      options.toleranceSeconds,
    );

    if (evaluation === null) {
      return fail('generic', 'HEADER_MALFORMED', 'The timestamp header is not unix seconds.', {
        ...diagnostics,
        timestamp: timestampValue,
      });
    }

    diagnostics.timestamp = timestampValue;
    diagnostics.timestampSkewSeconds = String(evaluation.skewSeconds);
    if (options.toleranceSeconds !== undefined) {
      diagnostics.toleranceSeconds = String(options.toleranceSeconds);
    }

    if (!evaluation.withinTolerance) {
      return fail(
        'generic',
        'TIMESTAMP_OUT_OF_TOLERANCE',
        `The signed timestamp is ${String(Math.abs(evaluation.skewSeconds))}s from the reference instant, outside the configured tolerance.`,
        diagnostics,
      );
    }
  }

  if (!matched) {
    return fail(
      'generic',
      'DIGEST_MISMATCH',
      'The digest computed from this secret and body does not match the signature header.',
      diagnostics,
    );
  }

  return pass('generic', diagnostics);
}
