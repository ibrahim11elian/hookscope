import type { VerifyRequest, VerifyResponse } from '../contracts/verify.js';
import { verifyGenericSignature } from './generic.js';
import { verifyGitHubSignature } from './github.js';
import { verifyStripeSignature } from './stripe.js';
import type { VerificationContext } from './types.js';

/**
 * Verifies a captured request's signature.
 *
 * The request argument is the parsed `verifyRequestSchema` output, so defaults (GitHub's algorithm,
 * the generic scheme's encoding and template) are already applied and this function has no
 * fallbacks of its own to drift out of sync with the contract.
 *
 * The result is never a bare boolean: an invalid signature carries a specific reason, because
 * "invalid" alone is exactly the unhelpful answer developers already get from their own handler.
 */
export function verifySignature(
  request: VerifyRequest,
  context: VerificationContext,
): VerifyResponse {
  switch (request.scheme) {
    case 'stripe':
      return verifyStripeSignature(context, {
        secret: request.secret,
        ...(request.toleranceSeconds !== undefined
          ? { toleranceSeconds: request.toleranceSeconds }
          : {}),
      });

    case 'github':
      return verifyGitHubSignature(context, {
        secret: request.secret,
        algorithm: request.algorithm,
      });

    case 'generic':
      return verifyGenericSignature(context, {
        secret: request.secret,
        options: request.options,
      });
  }
}
