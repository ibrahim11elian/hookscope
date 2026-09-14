import { ERROR_CODES, errorEnvelopeSchema } from '@hookscope/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { REQUEST_ID_HEADER, resolveRequestId } from '../src/http/middleware/requestContext.js';
import { createTestHarness, type TestHarness } from './helpers/testApp.js';

let harness: TestHarness;

beforeAll(() => {
  harness = createTestHarness();
});

afterAll(async () => {
  await harness.dispose();
});

describe('health probes', () => {
  it('reports liveness without touching the database', async () => {
    const response = await request(harness.app).get('/healthz');

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ status: 'ok', version: 'test' });
    expect(response.body.uptimeSeconds).toBeGreaterThanOrEqual(0);
  });

  it('reports readiness only when the database answers', async () => {
    const response = await request(harness.app).get('/readyz');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ready' });
  });

  it('fails readiness with a 503 envelope when the database is unreachable', async () => {
    // A deliberately wrong port: nothing is listening, so the pool cannot connect. This is the case
    // that must remove an instance from the load balancer rather than serve broken traffic.
    const broken = createTestHarness({
      DATABASE_URL: 'postgresql://hookscope:hookscope@127.0.0.1:1/hookscope',
    });

    try {
      const response = await request(broken.app).get('/readyz');

      expect(response.status).toBe(503);
      expect(response.body.error.code).toBe(ERROR_CODES.SERVICE_UNAVAILABLE);
    } finally {
      await broken.dispose();
    }
  });
});

describe('error envelope', () => {
  it('answers an unknown route with the shared envelope', async () => {
    const response = await request(harness.app).get('/does-not-exist');

    expect(response.status).toBe(404);
    expect(errorEnvelopeSchema.safeParse(response.body).success).toBe(true);
    expect(response.body.error.code).toBe(ERROR_CODES.NOT_FOUND);
    expect(response.body.error.requestId).toBe(response.headers[REQUEST_ID_HEADER]);
  });

  it('rejects malformed JSON as a validation failure, not a 500', async () => {
    const response = await request(harness.app)
      .post('/api/v1/anything')
      .set('content-type', 'application/json')
      .send('{"broken":');

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
  });

  it('rejects an oversized JSON body with 413', async () => {
    const response = await request(harness.app)
      .post('/api/v1/anything')
      .set('content-type', 'application/json')
      .send(JSON.stringify({ padding: 'x'.repeat(300 * 1024) }));

    expect(response.status).toBe(413);
    expect(response.body.error.code).toBe(ERROR_CODES.PAYLOAD_TOO_LARGE);
  });
});

describe('correlation id', () => {
  it('generates one and returns it on the response', async () => {
    const response = await request(harness.app).get('/healthz');

    expect(response.headers[REQUEST_ID_HEADER]).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
  });

  it('propagates a safe caller-supplied id', async () => {
    const response = await request(harness.app)
      .get('/healthz')
      .set(REQUEST_ID_HEADER, 'trace-abc_123.4');

    expect(response.headers[REQUEST_ID_HEADER]).toBe('trace-abc_123.4');
  });

  it.each([
    ['too long', 'a'.repeat(129)],
    ['unsafe characters', 'abc<script>'],
    ['empty', ''],
  ])('replaces an unusable caller id (%s) with a generated one', async (_label, candidate) => {
    // The id is written into every log line for the request, so an unvalidated value is a
    // log-injection vector.
    const response = await request(harness.app).get('/healthz').set(REQUEST_ID_HEADER, candidate);

    expect(response.headers[REQUEST_ID_HEADER]).not.toBe(candidate);
    expect(response.headers[REQUEST_ID_HEADER]).toMatch(/^[0-9a-f-]{36}$/);
  });

  it.each([
    ['CRLF injection', 'abc\r\nX-Injected: yes'],
    ['bare newline', 'abc\ndef'],
    ['null byte', 'abc\u0000'],
    ['repeated header', ['first value with spaces', 'second']],
  ])('rejects %s at the resolver', (_label, candidate) => {
    // These cannot be exercised end to end: Node's HTTP client refuses to send a header containing
    // control characters, so the resolver is tested directly.
    const resolved = resolveRequestId(candidate);

    expect(resolved).not.toBe(candidate);
    expect(resolved).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('takes the first value when the header is repeated with a safe value', () => {
    expect(resolveRequestId(['trace-1', 'trace-2'])).toBe('trace-1');
  });
});

describe('security posture', () => {
  it('does not advertise the framework', async () => {
    const response = await request(harness.app).get('/healthz');

    expect(response.headers['x-powered-by']).toBeUndefined();
  });

  it('sets the helmet baseline headers', async () => {
    const response = await request(harness.app).get('/healthz');

    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(response.headers['strict-transport-security']).toContain('max-age=');
  });
});

describe('CORS', () => {
  it('allows a configured origin', async () => {
    const response = await request(harness.app)
      .get('/healthz')
      .set('origin', 'http://localhost:5173');

    expect(response.status).toBe(200);
    expect(response.headers['access-control-allow-origin']).toBe('http://localhost:5173');
  });

  it('rejects an origin that is not on the allowlist', async () => {
    const response = await request(harness.app).get('/healthz').set('origin', 'https://evil.test');

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
  });

  it('allows requests with no Origin at all, because CORS is a browser protection', async () => {
    // Webhook providers and the CLI agent send no Origin; enforcing CORS against them would break
    // every non-browser client while protecting nobody.
    const response = await request(harness.app).get('/healthz');

    expect(response.status).toBe(200);
  });

  it('answers a preflight for an allowed origin', async () => {
    const response = await request(harness.app)
      .options('/api/v1/inboxes')
      .set('origin', 'http://localhost:5173')
      .set('access-control-request-method', 'POST')
      .set('access-control-request-headers', 'authorization,content-type');

    expect(response.status).toBe(204);
    expect(response.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(response.headers['access-control-expose-headers']).toContain('x-request-id');
  });

  it('does not allow credentialed cross-origin requests', async () => {
    const response = await request(harness.app)
      .get('/healthz')
      .set('origin', 'http://localhost:5173');

    expect(response.headers['access-control-allow-credentials']).toBeUndefined();
  });
});
