import { computeDigest, decodeDigest, digestsMatch, encodeDigest } from './hmac.js';
import { readHeader } from './payload.js';
import {
  fail,
  pass,
  type Diagnostics,
  type VerificationContext,
  type VerifyResponse,
} from './types.js';

export const GITHUB_HEADERS = {
  sha1: 'x-hub-signature',
  sha256: 'x-hub-signature-256',
} as const;

export type GitHubAlgorithm = keyof typeof GITHUB_HEADERS;

/**
 * GitHub's scheme: HMAC over the raw body, hex-encoded, prefixed with the algorithm name.
 * `x-hub-signature` (sha1) is legacy and only checked when explicitly requested.
 */
export function verifyGitHubSignature(
  context: VerificationContext,
  config: { readonly secret: string; readonly algorithm: GitHubAlgorithm },
): VerifyResponse {
  const headerName = GITHUB_HEADERS[config.algorithm];
  const prefix = `${config.algorithm}=`;

  const diagnostics: Diagnostics = {
    header: headerName,
    algorithm: config.algorithm,
    encoding: 'hex',
    expectedPrefix: prefix,
  };

  const headerValue = readHeader(context.headers, headerName);
  if (headerValue === undefined) {
    return fail(
      'github',
      'HEADER_MISSING',
      `No ${headerName} header was present on this request.`,
      diagnostics,
    );
  }

  if (!headerValue.startsWith(prefix)) {
    return fail(
      'github',
      'HEADER_MALFORMED',
      `The ${headerName} header must start with "${prefix}".`,
      { ...diagnostics, providedSignature: headerValue.slice(0, 128) },
    );
  }

  const providedHex = headerValue.slice(prefix.length);
  const provided = decodeDigest(providedHex, 'hex');
  if (provided === null) {
    return fail('github', 'HEADER_MALFORMED', `The ${headerName} digest is not valid hex.`, {
      ...diagnostics,
      providedSignature: providedHex.slice(0, 128),
    });
  }

  const expected = computeDigest(config.algorithm, config.secret, context.rawBody);

  Object.assign(diagnostics, {
    providedSignature: providedHex,
    computedDigest: encodeDigest(expected, 'hex'),
    bodyBytes: String(context.rawBody.length),
  });

  if (!digestsMatch(expected, provided)) {
    return fail(
      'github',
      'DIGEST_MISMATCH',
      'The digest computed from this secret and body does not match the signature header.',
      diagnostics,
    );
  }

  return pass('github', diagnostics);
}
