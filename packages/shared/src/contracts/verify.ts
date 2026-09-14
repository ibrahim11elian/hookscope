import { z } from 'zod';

import { LIMITS } from '../constants.js';

export const signatureSchemeSchema = z.enum(['stripe', 'github', 'generic']);

export const hmacAlgorithmSchema = z.enum(['sha1', 'sha256', 'sha512']);

export const digestEncodingSchema = z.enum(['hex', 'base64']);

const secretSchema = z.string().min(1).max(LIMITS.signingSecretMaxLength);

const toleranceSecondsSchema = z.number().int().min(0).max(86_400);

/**
 * A scheme description broad enough to cover most providers without special-casing each one.
 * `payloadTemplate` supports `{timestamp}` and `{body}` placeholders, which is how providers that
 * bind a timestamp into the signed payload (Stripe, Slack, Shopify variants) are expressed.
 */
export const genericSignatureOptionsSchema = z.object({
  headerName: z.string().trim().min(1).max(128),
  algorithm: hmacAlgorithmSchema.default('sha256'),
  encoding: digestEncodingSchema.default('hex'),
  /** Literal prefix stripped from the header value before comparison, e.g. `sha256=`. */
  prefix: z.string().max(64).optional(),
  payloadTemplate: z.string().min(1).max(256).default('{body}'),
  timestampHeaderName: z.string().trim().min(1).max(128).optional(),
  toleranceSeconds: toleranceSecondsSchema.optional(),
});

export const verifyRequestSchema = z.discriminatedUnion('scheme', [
  z.object({
    scheme: z.literal('stripe'),
    secret: secretSchema,
    toleranceSeconds: toleranceSecondsSchema.optional(),
  }),
  z.object({
    scheme: z.literal('github'),
    secret: secretSchema,
    algorithm: z.enum(['sha1', 'sha256']).default('sha256'),
  }),
  z.object({
    scheme: z.literal('generic'),
    secret: secretSchema,
    options: genericSignatureOptionsSchema,
  }),
]);

/**
 * Why verification failed. The point of the product is that "invalid" is not a useful answer — the
 * developer needs to know whether the header was missing, the clock was off, or the digest differed.
 */
export const verificationFailureReasonSchema = z.enum([
  'HEADER_MISSING',
  'HEADER_MALFORMED',
  'TIMESTAMP_MISSING',
  'TIMESTAMP_OUT_OF_TOLERANCE',
  'DIGEST_MISMATCH',
  'UNSUPPORTED_ALGORITHM',
]);

/** Non-sensitive diagnostics: header names, digest prefixes, timestamp deltas. Never the secret. */
const diagnosticsSchema = z.record(z.string(), z.string());

export const verifyResponseSchema = z.discriminatedUnion('valid', [
  z.object({
    valid: z.literal(true),
    scheme: signatureSchemeSchema,
    diagnostics: diagnosticsSchema,
  }),
  z.object({
    valid: z.literal(false),
    scheme: signatureSchemeSchema,
    reason: verificationFailureReasonSchema,
    message: z.string(),
    diagnostics: diagnosticsSchema,
  }),
]);

export type SignatureScheme = z.infer<typeof signatureSchemeSchema>;
export type HmacAlgorithm = z.infer<typeof hmacAlgorithmSchema>;
export type DigestEncoding = z.infer<typeof digestEncodingSchema>;
export type GenericSignatureOptions = z.infer<typeof genericSignatureOptionsSchema>;
export type GenericSignatureOptionsInput = z.input<typeof genericSignatureOptionsSchema>;
export type VerifyRequest = z.infer<typeof verifyRequestSchema>;
export type VerificationFailureReason = z.infer<typeof verificationFailureReasonSchema>;
export type VerifyResponse = z.infer<typeof verifyResponseSchema>;
