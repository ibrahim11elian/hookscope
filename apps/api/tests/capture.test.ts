import {
  API_BASE_PATH,
  ERROR_CODES,
  INGEST_BASE_PATH,
  captureAcknowledgementSchema,
  createInboxResponseSchema,
} from '@hookscope/shared';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import {
  capturedPathSuffix,
  ingestKeyFromUrl,
  normalizeHeaders,
  normalizeQuery,
} from '../src/http/routes/ingest.js';
import { createTestHarness, type TestHarness } from './helpers/testApp.js';

let harness: TestHarness;
const createdIds: string[] = [];

interface CreatedInbox {
  readonly id: string;
  readonly token: string;
  readonly ingestKey: string;
}

async function createInbox(harnessToUse: TestHarness = harness): Promise<CreatedInbox> {
  const response = await request(harnessToUse.app).post(`${API_BASE_PATH}/inboxes`).send({});
  const parsed = createInboxResponseSchema.parse(response.body);
  createdIds.push(parsed.inbox.id);

  return { id: parsed.inbox.id, token: parsed.token, ingestKey: parsed.inbox.ingestKey };
}

function captureUrl(ingestKey: string, suffix = ''): string {
  return `${INGEST_BASE_PATH}/${ingestKey}${suffix}`;
}

beforeAll(() => {
  harness = createTestHarness();
});

afterEach(async () => {
  if (createdIds.length > 0) {
    await harness.prisma.inbox.deleteMany({ where: { id: { in: createdIds.splice(0) } } });
  }
});

afterAll(async () => {
  await harness.dispose();
});

describe('capture', () => {
  it('acknowledges a captured webhook with its id and sequence', async () => {
    const inbox = await createInbox();

    const response = await request(harness.app)
      .post(captureUrl(inbox.ingestKey))
      .set('content-type', 'application/json')
      .send({ id: 'evt_1' });

    expect(response.status).toBe(200);
    const ack = captureAcknowledgementSchema.parse(response.body);
    expect(ack.ok).toBe(true);
    expect(ack.seq).toMatch(/^\d+$/);
  });

  it('stores the body byte-for-byte, including bytes that are not valid UTF-8', async () => {
    const inbox = await createInbox();
    const payload = Buffer.from([0x7b, 0x00, 0xfd, 0xfe, 0xff, 0x7d]);

    const response = await request(harness.app)
      .post(captureUrl(inbox.ingestKey))
      .set('content-type', 'application/octet-stream')
      .send(payload);

    const stored = await harness.prisma.capturedRequest.findUniqueOrThrow({
      where: { id: response.body.requestId },
    });

    // Any text round trip in the capture path would corrupt these bytes and break HMAC verification.
    expect(Array.from(stored.body ?? [])).toEqual(Array.from(payload));
    expect(stored.bodySize).toBe(payload.length);
    expect(stored.contentType).toBe('application/octet-stream');
  });

  it('captures a body sent without a Content-Type header', async () => {
    const inbox = await createInbox();

    // Matching on '*/*' would skip this request entirely; plenty of senders omit the header.
    const response = await request(harness.app)
      .post(captureUrl(inbox.ingestKey))
      .set('content-type', '')
      .send('raw text body');

    expect(response.status).toBe(200);
    const stored = await harness.prisma.capturedRequest.findUniqueOrThrow({
      where: { id: response.body.requestId },
    });

    expect(Buffer.from(stored.body ?? []).toString('utf8')).toBe('raw text body');
  });

  it.each(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'])(
    'accepts the %s method',
    async (method) => {
      const inbox = await createInbox();

      const response = await request(harness.app)[
        method.toLowerCase() as 'get' | 'post' | 'put' | 'patch' | 'delete' | 'options'
      ](captureUrl(inbox.ingestKey));

      expect(response.status).toBe(200);

      const stored = await harness.prisma.capturedRequest.findFirstOrThrow({
        where: { inboxId: inbox.id },
      });
      expect(stored.method).toBe(method);
    },
  );

  it('accepts HEAD and records it, even though no body comes back', async () => {
    const inbox = await createInbox();

    const response = await request(harness.app).head(captureUrl(inbox.ingestKey));

    expect(response.status).toBe(200);
    const stored = await harness.prisma.capturedRequest.findFirstOrThrow({
      where: { inboxId: inbox.id },
    });
    expect(stored.method).toBe('HEAD');
  });

  it('records the path suffix so one inbox can distinguish sources', async () => {
    const inbox = await createInbox();

    await request(harness.app).post(captureUrl(inbox.ingestKey, '/github/push'));

    const stored = await harness.prisma.capturedRequest.findFirstOrThrow({
      where: { inboxId: inbox.id },
    });
    expect(stored.path).toBe('/github/push');
  });

  it('records "/" when nothing was appended', async () => {
    const inbox = await createInbox();

    await request(harness.app).post(captureUrl(inbox.ingestKey));

    const stored = await harness.prisma.capturedRequest.findFirstOrThrow({
      where: { inboxId: inbox.id },
    });
    expect(stored.path).toBe('/');
  });

  it('records query parameters, including repeats, without the query in the path', async () => {
    const inbox = await createInbox();

    await request(harness.app).post(captureUrl(inbox.ingestKey, '/hook?a=1&b=x&b=y'));

    const stored = await harness.prisma.capturedRequest.findFirstOrThrow({
      where: { inboxId: inbox.id },
    });

    expect(stored.path).toBe('/hook');
    expect(stored.query).toEqual({ a: '1', b: ['x', 'y'] });
  });

  it('records headers with lower-cased names', async () => {
    const inbox = await createInbox();

    await request(harness.app)
      .post(captureUrl(inbox.ingestKey))
      .set('Stripe-Signature', 't=1,v1=abc')
      .set('X-Custom', 'kept')
      .send({});

    const stored = await harness.prisma.capturedRequest.findFirstOrThrow({
      where: { inboxId: inbox.id },
    });
    const headers = stored.headers as Record<string, string>;

    expect(headers['stripe-signature']).toBe('t=1,v1=abc');
    expect(headers['x-custom']).toBe('kept');
  });

  it('records the source address and a handling duration', async () => {
    const inbox = await createInbox();

    await request(harness.app).post(captureUrl(inbox.ingestKey)).send({});

    const stored = await harness.prisma.capturedRequest.findFirstOrThrow({
      where: { inboxId: inbox.id },
    });

    expect(stored.sourceIp.length).toBeGreaterThan(0);
    expect(stored.sourceIp.length).toBeLessThanOrEqual(45);
    expect(stored.durationMs).toBeGreaterThanOrEqual(0);
  });

  it('stores SQL NULL for a request with no body, distinct from a zero-length one', async () => {
    const inbox = await createInbox();

    await request(harness.app).get(captureUrl(inbox.ingestKey));

    const stored = await harness.prisma.capturedRequest.findFirstOrThrow({
      where: { inboxId: inbox.id },
    });

    expect(stored.body).toBeNull();
    expect(stored.bodySize).toBe(0);
  });

  it('assigns an increasing sequence and updates the inbox counters', async () => {
    const inbox = await createInbox();

    const first = await request(harness.app).post(captureUrl(inbox.ingestKey)).send({ n: 1 });
    const second = await request(harness.app).post(captureUrl(inbox.ingestKey)).send({ n: 2 });

    expect(BigInt(second.body.seq)).toBeGreaterThan(BigInt(first.body.seq));

    const row = await harness.prisma.inbox.findUniqueOrThrow({ where: { id: inbox.id } });
    expect(row.requestCount).toBe(2);
    expect(row.lastSeenAt).not.toBeNull();
  });
});

describe('capture rejections', () => {
  it('answers 404 for an ingest key that matches no inbox', async () => {
    const response = await request(harness.app).post(captureUrl('aaaaaaaaaaaaaaaaaaaaaaaaaaa'));

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe(ERROR_CODES.NOT_FOUND);
  });

  it('answers 404 for an expired inbox and stores nothing', async () => {
    const inbox = await createInbox();
    await harness.prisma.inbox.update({
      where: { id: inbox.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    const response = await request(harness.app).post(captureUrl(inbox.ingestKey)).send({});

    expect(response.status).toBe(404);
    expect(await harness.prisma.capturedRequest.count({ where: { inboxId: inbox.id } })).toBe(0);
  });

  it('rejects a body over the configured cap with 413 and persists nothing', async () => {
    const small = createTestHarness({ MAX_BODY_BYTES: '2048' });

    try {
      const inbox = await createInbox(small);

      const response = await request(small.app)
        .post(captureUrl(inbox.ingestKey))
        .set('content-type', 'application/octet-stream')
        .send(Buffer.alloc(4096, 1));

      expect(response.status).toBe(413);
      expect(response.body.error.code).toBe(ERROR_CODES.PAYLOAD_TOO_LARGE);
      // A partial body must never be recorded.
      expect(await small.prisma.capturedRequest.count({ where: { inboxId: inbox.id } })).toBe(0);
    } finally {
      await small.dispose();
    }
  });

  it('accepts a body exactly at the cap', async () => {
    const small = createTestHarness({ MAX_BODY_BYTES: '2048' });

    try {
      const inbox = await createInbox(small);

      const response = await request(small.app)
        .post(captureUrl(inbox.ingestKey))
        .set('content-type', 'application/octet-stream')
        .send(Buffer.alloc(2048, 7));

      expect(response.status).toBe(200);
    } finally {
      await small.dispose();
    }
  });

  it('rate limits per inbox and reports a retry hint', async () => {
    const limited = createTestHarness({ CAPTURE_RATE_PER_MIN: '2' });

    try {
      const inbox = await createInbox(limited);

      const results = [
        await request(limited.app).post(captureUrl(inbox.ingestKey)).send({}),
        await request(limited.app).post(captureUrl(inbox.ingestKey)).send({}),
        await request(limited.app).post(captureUrl(inbox.ingestKey)).send({}),
      ];

      expect(results.map((response) => response.status)).toEqual([200, 200, 429]);
      expect(results[2]?.body.error.code).toBe(ERROR_CODES.RATE_LIMITED);
      expect(Number(results[2]?.headers['retry-after'])).toBeGreaterThan(0);
    } finally {
      await limited.dispose();
    }
  });

  it('limits one inbox without affecting another', async () => {
    const limited = createTestHarness({ CAPTURE_RATE_PER_MIN: '1' });

    try {
      const first = await createInbox(limited);
      const second = await createInbox(limited);

      expect((await request(limited.app).post(captureUrl(first.ingestKey))).status).toBe(200);
      expect((await request(limited.app).post(captureUrl(first.ingestKey))).status).toBe(429);
      expect((await request(limited.app).post(captureUrl(second.ingestKey))).status).toBe(200);
    } finally {
      await limited.dispose();
    }
  });
});

describe('eviction at the stored-request cap', () => {
  it('evicts oldest-first rather than refusing new captures', async () => {
    const capped = createTestHarness({ INBOX_MAX_REQUESTS: '3' });

    try {
      const inbox = await createInbox(capped);

      for (let index = 0; index < 5; index += 1) {
        const response = await request(capped.app)
          .post(captureUrl(inbox.ingestKey, `/n/${String(index)}`))
          .send({ index });

        // Capture keeps succeeding; it is the oldest data that goes, not the newest request.
        expect(response.status).toBe(200);
      }

      const remaining = await capped.prisma.capturedRequest.findMany({
        where: { inboxId: inbox.id },
        orderBy: { seq: 'desc' },
        select: { path: true },
      });

      expect(remaining.map((row) => row.path)).toEqual(['/n/4', '/n/3', '/n/2']);

      const row = await capped.prisma.inbox.findUniqueOrThrow({ where: { id: inbox.id } });
      // The counter is recomputed from the rows, so it cannot drift away from reality.
      expect(row.requestCount).toBe(3);
    } finally {
      await capped.dispose();
    }
  });
});

describe('path and query helpers', () => {
  it.each([
    ['/i/KEY', '/'],
    ['/i/KEY/', '/'],
    ['/i/KEY/github/push', '/github/push'],
    ['/i/KEY/hook?a=1', '/hook'],
    ['/i/KEY?a=1', '/'],
    ['/somewhere/else', '/'],
  ])('derives the suffix of %s as %s', (url, expected) => {
    expect(capturedPathSuffix(url, 'KEY')).toBe(expected);
  });

  it('truncates an over-long suffix rather than losing the payload', () => {
    const suffix = capturedPathSuffix(`/i/KEY/${'x'.repeat(4000)}`, 'KEY');
    expect(suffix).toHaveLength(2048);
  });

  it.each([
    ['/i/KEY', {}],
    ['/i/KEY?a=1', { a: '1' }],
    ['/i/KEY?a=1&a=2', { a: ['1', '2'] }],
    ['/i/KEY?empty=', { empty: '' }],
    ['/i/KEY?flag', { flag: '' }],
    ['/i/KEY?enc=a%20b', { enc: 'a b' }],
  ])('normalises the query of %s', (url, expected) => {
    expect(normalizeQuery(url)).toEqual(expected);
  });

  it('keeps bracket syntax flat instead of inventing nested objects', () => {
    // Express's default parser would turn this into { a: { b: 'c' } }, which is not what was sent.
    expect(normalizeQuery('/i/KEY?a[b]=c')).toEqual({ 'a[b]': 'c' });
  });

  it.each([
    ['/i/KEY', 'KEY'],
    ['/i/KEY/', 'KEY'],
    ['/i/KEY/github/push', 'KEY'],
    ['/i/KEY?a=1', 'KEY'],
    ['/i/a%20b', 'a b'],
    ['/i/', null],
    ['/i', null],
    ['/other/KEY', null],
  ])('reads the ingest key of %s from the URL', (url, expected) => {
    // The rate limiter needs the key before route matching populates req.params, and before the body
    // parser buffers anything.
    expect(ingestKeyFromUrl(url)).toBe(expected);
  });

  it('still returns a bucket key for a malformed percent escape', () => {
    expect(ingestKeyFromUrl('/i/%E0%A4%A')).toBe('%E0%A4%A');
  });

  it('drops undefined header entries and collapses single-value arrays', () => {
    expect(
      normalizeHeaders({
        'content-type': 'application/json',
        'x-absent': undefined,
        'x-single': ['only'],
        'x-multi': ['one', 'two'],
      }),
    ).toEqual({
      'content-type': 'application/json',
      'x-single': 'only',
      'x-multi': ['one', 'two'],
    });
  });
});
