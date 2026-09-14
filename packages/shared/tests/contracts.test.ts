import { describe, expect, it } from 'vitest';

import { LIMITS } from '../src/constants.js';
import { createInboxRequestSchema } from '../src/contracts/inbox.js';
import {
  capturedBodySchema,
  listRequestsQuerySchema,
  capturedRequestSummarySchema,
} from '../src/contracts/request.js';
import { createReplayRequestSchema } from '../src/contracts/replay.js';
import { reportDeliveryRequestSchema } from '../src/contracts/agent.js';
import { verifyRequestSchema, verifyResponseSchema } from '../src/contracts/verify.js';

describe('createInboxRequestSchema', () => {
  it('accepts an absent name', () => {
    expect(createInboxRequestSchema.parse({})).toEqual({});
  });

  it('trims and accepts a name at the limit', () => {
    const name = 'n'.repeat(LIMITS.inboxNameMaxLength);
    expect(createInboxRequestSchema.parse({ name: `  ${name}  ` })).toEqual({ name });
  });

  it('rejects a name past the limit', () => {
    const result = createInboxRequestSchema.safeParse({
      name: 'n'.repeat(LIMITS.inboxNameMaxLength + 1),
    });
    expect(result.success).toBe(false);
  });

  it('rejects a non-string name', () => {
    expect(createInboxRequestSchema.safeParse({ name: 42 }).success).toBe(false);
  });

  it('rejects a whitespace-only name', () => {
    expect(createInboxRequestSchema.safeParse({ name: '   ' }).success).toBe(false);
  });
});

describe('listRequestsQuerySchema', () => {
  it('applies the default page size', () => {
    expect(listRequestsQuerySchema.parse({}).limit).toBe(LIMITS.requestPageSizeDefault);
  });

  it('coerces a query-string limit', () => {
    expect(listRequestsQuerySchema.parse({ limit: '25' }).limit).toBe(25);
  });

  it('rejects a limit above the maximum instead of silently clamping', () => {
    const result = listRequestsQuerySchema.safeParse({
      limit: String(LIMITS.requestPageSizeMax + 1),
    });
    expect(result.success).toBe(false);
  });

  it('rejects a zero or fractional limit', () => {
    expect(listRequestsQuerySchema.safeParse({ limit: '0' }).success).toBe(false);
    expect(listRequestsQuerySchema.safeParse({ limit: '1.5' }).success).toBe(false);
  });

  it('accepts the supported filters and rejects an unknown method', () => {
    expect(listRequestsQuerySchema.parse({ method: 'POST', path: '/hooks', q: 'charge' })).toEqual({
      method: 'POST',
      path: '/hooks',
      q: 'charge',
      limit: LIMITS.requestPageSizeDefault,
    });
    expect(listRequestsQuerySchema.safeParse({ method: 'TRACE' }).success).toBe(false);
  });
});

describe('capturedBodySchema', () => {
  it('accepts an empty body only with size zero', () => {
    expect(capturedBodySchema.parse({ encoding: 'empty', size: 0 })).toEqual({
      encoding: 'empty',
      size: 0,
    });
    expect(capturedBodySchema.safeParse({ encoding: 'empty', size: 5 }).success).toBe(false);
  });

  it('requires a JSON verdict on a textual body', () => {
    expect(capturedBodySchema.safeParse({ encoding: 'utf8', size: 2, text: '{}' }).success).toBe(
      false,
    );

    expect(
      capturedBodySchema.parse({
        encoding: 'utf8',
        size: 2,
        text: '{}',
        json: { valid: true },
      }),
    ).toMatchObject({ json: { valid: true } });
  });

  it('requires an error message on an invalid JSON verdict', () => {
    expect(
      capturedBodySchema.safeParse({
        encoding: 'utf8',
        size: 1,
        text: '{',
        json: { valid: false },
      }).success,
    ).toBe(false);

    expect(
      capturedBodySchema.parse({
        encoding: 'utf8',
        size: 1,
        text: '{',
        json: { valid: false, error: 'Unexpected end of JSON input' },
      }),
    ).toMatchObject({ json: { valid: false, error: 'Unexpected end of JSON input' } });
  });

  it('represents binary bodies as base64', () => {
    expect(capturedBodySchema.parse({ encoding: 'base64', size: 3, base64: 'AAEC' })).toMatchObject(
      { base64: 'AAEC' },
    );
  });
});

describe('createReplayRequestSchema', () => {
  it('requires a target URL for a direct replay', () => {
    expect(
      createReplayRequestSchema.parse({ mode: 'DIRECT', targetUrl: 'https://x.test/hook' }),
    ).toMatchObject({ mode: 'DIRECT' });
    expect(createReplayRequestSchema.safeParse({ mode: 'DIRECT' }).success).toBe(false);
    expect(
      createReplayRequestSchema.safeParse({ mode: 'DIRECT', targetUrl: 'not-a-url' }).success,
    ).toBe(false);
  });

  it('takes no target for an agent replay, because the agent owns it', () => {
    expect(createReplayRequestSchema.parse({ mode: 'AGENT' })).toEqual({ mode: 'AGENT' });
  });

  it('rejects an unknown mode', () => {
    expect(createReplayRequestSchema.safeParse({ mode: 'SOMETHING' }).success).toBe(false);
  });
});

describe('verifyRequestSchema', () => {
  it('defaults the GitHub algorithm to sha256', () => {
    expect(verifyRequestSchema.parse({ scheme: 'github', secret: 's3cret' })).toEqual({
      scheme: 'github',
      secret: 's3cret',
      algorithm: 'sha256',
    });
  });

  it('defaults generic options', () => {
    const parsed = verifyRequestSchema.parse({
      scheme: 'generic',
      secret: 's3cret',
      options: { headerName: 'X-Signature' },
    });

    expect(parsed).toMatchObject({
      options: { algorithm: 'sha256', encoding: 'hex', payloadTemplate: '{body}' },
    });
  });

  it('requires a secret', () => {
    expect(verifyRequestSchema.safeParse({ scheme: 'stripe' }).success).toBe(false);
    expect(verifyRequestSchema.safeParse({ scheme: 'stripe', secret: '' }).success).toBe(false);
  });

  it('rejects a tolerance outside the supported window', () => {
    expect(
      verifyRequestSchema.safeParse({ scheme: 'stripe', secret: 's', toleranceSeconds: -1 })
        .success,
    ).toBe(false);
  });
});

describe('verifyResponseSchema', () => {
  it('requires a reason when invalid', () => {
    expect(
      verifyResponseSchema.safeParse({ valid: false, scheme: 'stripe', diagnostics: {} }).success,
    ).toBe(false);

    expect(
      verifyResponseSchema.parse({
        valid: false,
        scheme: 'stripe',
        reason: 'DIGEST_MISMATCH',
        message: 'Computed digest does not match any signature in the header.',
        diagnostics: { header: 'stripe-signature' },
      }),
    ).toMatchObject({ reason: 'DIGEST_MISMATCH' });
  });

  it('accepts a valid result without a reason', () => {
    expect(
      verifyResponseSchema.parse({ valid: true, scheme: 'github', diagnostics: {} }),
    ).toMatchObject({ valid: true });
  });
});

describe('reportDeliveryRequestSchema', () => {
  it('requires a failure kind and message on failure', () => {
    expect(
      reportDeliveryRequestSchema.safeParse({
        status: 'FAILED',
        sessionId: 'sess1',
        requestId: 'req1',
        durationMs: 12,
      }).success,
    ).toBe(false);

    expect(
      reportDeliveryRequestSchema.parse({
        status: 'FAILED',
        sessionId: 'sess1',
        requestId: 'req1',
        failureKind: 'CONNECTION',
        errorMessage: 'ECONNREFUSED 127.0.0.1:3000',
        durationMs: 12,
      }),
    ).toMatchObject({ failureKind: 'CONNECTION' });
  });

  it('requires a response code on success', () => {
    expect(
      reportDeliveryRequestSchema.safeParse({
        status: 'SUCCEEDED',
        sessionId: 'sess1',
        requestId: 'req1',
        durationMs: 8,
      }).success,
    ).toBe(false);
  });
});

describe('capturedRequestSummarySchema', () => {
  it('accepts a well-formed summary', () => {
    const summary = {
      id: 'req_1',
      inboxId: 'inb_1',
      seq: '1428',
      method: 'POST',
      path: '/',
      bodySize: 812,
      contentType: 'application/json',
      sourceIp: '203.0.113.9',
      receivedAt: '2026-09-14T10:00:00.000Z',
      durationMs: 3,
      replayCount: 0,
    };
    expect(capturedRequestSummarySchema.parse(summary)).toEqual(summary);
  });

  it('rejects a non-numeric sequence', () => {
    expect(
      capturedRequestSummarySchema.safeParse({
        id: 'req_1',
        inboxId: 'inb_1',
        seq: 'abc',
        method: 'POST',
        path: '/',
        bodySize: 0,
        contentType: null,
        sourceIp: '::1',
        receivedAt: '2026-09-14T10:00:00.000Z',
        durationMs: 1,
        replayCount: 0,
      }).success,
    ).toBe(false);
  });
});
