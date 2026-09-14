/**
 * Node-only entry point. Imported as `@hookscope/shared/signatures` so that `node:crypto` never
 * enters the browser dashboard's module graph.
 */

export { verifySignature } from './verify.js';
export {
  STRIPE_SIGNATURE_HEADER,
  STRIPE_DEFAULT_TOLERANCE_SECONDS,
  parseStripeSignatureHeader,
  verifyStripeSignature,
} from './stripe.js';
export { GITHUB_HEADERS, verifyGitHubSignature, type GitHubAlgorithm } from './github.js';
export { verifyGenericSignature } from './generic.js';
export { computeDigest, decodeDigest, digestsMatch, encodeDigest } from './hmac.js';
export {
  buildTemplatedPayload,
  concatBytes,
  encodeText,
  previewPayload,
  readHeader,
  templateUsesTimestamp,
  TEMPLATE_PLACEHOLDERS,
} from './payload.js';
export { evaluateTimestamp, type TimestampEvaluation } from './timestamp.js';
export type { Diagnostics, HeaderLookup, VerificationContext } from './types.js';
