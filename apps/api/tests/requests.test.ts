import {
  API_BASE_PATH,
  ERROR_CODES,
  INGEST_BASE_PATH,
  LIMITS,
  capturedRequestDetailSchema,
  createInboxResponseSchema,
  listRequestsResponseSchema,
} from '@hookscope/shared';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { decodeCapturedBody, escapeLikeTerm } from '../src/services/requestQueryService.js';
import { createTestHarness, type TestHarness } from './helpers/testApp.js';

let harness: TestHarness;
const createdIds: string[] = [];

interface CreatedInbox {
  readonly id: string;
  readonly token: string;
  readonly ingestKey: string;
}

async function createInbox(): Promise<CreatedInbox> {
  const response = await request(harness.app).post(`${API_BASE_PATH}/inboxes`).send({});
  const parsed = createInboxResponseSchema.parse(response.body);
  createdIds.push(parsed.inbox.id);

  return { id: parsed.inbox.id, token: parsed.token, ingestKey: parsed.inbox.ingestKey };
}

interface CaptureOptions {
  readonly method?: 'get' | 'post' | 'put';
  readonly suffix?: string;
  readonly contentType?: string;
  readonly body?: string | Buffer;
  readonly headers?: Record<string, string>;
}

async function capture(inbox: CreatedInbox, options: CaptureOptions = {}): Promise<string> {
  const method = options.method ?? 'post';
  let pending = request(harness.app)[method](
    `${INGEST_BASE_PATH}/${inbox.ingestKey}${options.suffix ?? ''}`,
  );

  if (options.contentType !== undefined) {
    pending = pending.set('content-type', options.contentType);
  }
  for (const [name, value] of Object.entries(options.headers ?? {})) {
    pending = pending.set(name, value);
  }

  const response = options.body === undefined ? await pending : await pending.send(options.body);
  expect(response.status).toBe(200);

  return response.body.requestId as string;
}

function listUrl(inbox: CreatedInbox, query = ''): string {
  return `${API_BASE_PATH}/inboxes/${inbox.id}/requests${query}`;
}

function auth(inbox: CreatedInbox): [string, string] {
  return ['authorization', `Bearer ${inbox.token}`];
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

describe('GET /inboxes/:id/requests', () => {
  it('returns an empty page for a new inbox', async () => {
    const inbox = await createInbox();

    const response = await request(harness.app)
      .get(listUrl(inbox))
      .set(...auth(inbox));

    expect(response.status).toBe(200);
    expect(listRequestsResponseSchema.parse(response.body)).toEqual({
      items: [],
      nextCursor: null,
      hasMore: false,
    });
  });

  it('returns requests newest first', async () => {
    const inbox = await createInbox();
    await capture(inbox, { suffix: '/one' });
    await capture(inbox, { suffix: '/two' });
    await capture(inbox, { suffix: '/three' });

    const response = await request(harness.app)
      .get(listUrl(inbox))
      .set(...auth(inbox));

    expect(response.body.items.map((item: { path: string }) => item.path)).toEqual([
      '/three',
      '/two',
      '/one',
    ]);
  });

  it('includes a replay count per request', async () => {
    const inbox = await createInbox();
    const requestId = await capture(inbox);

    await harness.prisma.replayAttempt.createMany({
      data: [
        { id: 'rep0000000000000000001a', requestId, mode: 'DIRECT', target: 'https://a.test/' },
        { id: 'rep0000000000000000002a', requestId, mode: 'DIRECT', target: 'https://b.test/' },
      ],
    });

    const response = await request(harness.app)
      .get(listUrl(inbox))
      .set(...auth(inbox));

    expect(response.body.items[0].replayCount).toBe(2);
  });

  it('pages through with a cursor, with no gaps and no duplicates', async () => {
    const inbox = await createInbox();
    for (let index = 0; index < 5; index += 1) {
      await capture(inbox, { suffix: `/n/${String(index)}` });
    }

    const first = await request(harness.app)
      .get(listUrl(inbox, '?limit=2'))
      .set(...auth(inbox));
    expect(first.body.hasMore).toBe(true);
    expect(first.body.items.map((i: { path: string }) => i.path)).toEqual(['/n/4', '/n/3']);

    const second = await request(harness.app)
      .get(listUrl(inbox, `?limit=2&cursor=${encodeURIComponent(first.body.nextCursor)}`))
      .set(...auth(inbox));
    expect(second.body.items.map((i: { path: string }) => i.path)).toEqual(['/n/2', '/n/1']);

    const third = await request(harness.app)
      .get(listUrl(inbox, `?limit=2&cursor=${encodeURIComponent(second.body.nextCursor)}`))
      .set(...auth(inbox));
    expect(third.body.items.map((i: { path: string }) => i.path)).toEqual(['/n/0']);
    expect(third.body.hasMore).toBe(false);
    expect(third.body.nextCursor).toBeNull();
  });

  it('keeps paging stable when new requests arrive between pages', async () => {
    // The whole point of keyset pagination over an offset: an insert at the head must not shift the
    // remaining pages and cause a row to be skipped or repeated.
    const inbox = await createInbox();
    for (let index = 0; index < 4; index += 1) {
      await capture(inbox, { suffix: `/n/${String(index)}` });
    }

    const first = await request(harness.app)
      .get(listUrl(inbox, '?limit=2'))
      .set(...auth(inbox));
    expect(first.body.items.map((i: { path: string }) => i.path)).toEqual(['/n/3', '/n/2']);

    await capture(inbox, { suffix: '/n/new' });

    const second = await request(harness.app)
      .get(listUrl(inbox, `?limit=2&cursor=${encodeURIComponent(first.body.nextCursor)}`))
      .set(...auth(inbox));

    expect(second.body.items.map((i: { path: string }) => i.path)).toEqual(['/n/1', '/n/0']);
  });

  it('filters by method', async () => {
    const inbox = await createInbox();
    await capture(inbox, { method: 'post', suffix: '/posted' });
    await capture(inbox, { method: 'get', suffix: '/fetched' });
    await capture(inbox, { method: 'put', suffix: '/replaced' });

    const response = await request(harness.app)
      .get(listUrl(inbox, '?method=GET'))
      .set(...auth(inbox));

    expect(response.body.items).toHaveLength(1);
    expect(response.body.items[0].path).toBe('/fetched');
  });

  it('filters by a path substring, case-insensitively', async () => {
    const inbox = await createInbox();
    await capture(inbox, { suffix: '/github/push' });
    await capture(inbox, { suffix: '/stripe/charge' });

    const response = await request(harness.app)
      .get(listUrl(inbox, '?path=GITHUB'))
      .set(...auth(inbox));

    expect(response.body.items).toHaveLength(1);
    expect(response.body.items[0].path).toBe('/github/push');
  });

  it('searches the body text', async () => {
    const inbox = await createInbox();
    await capture(inbox, {
      contentType: 'application/json',
      body: JSON.stringify({ type: 'payment_intent.succeeded' }),
    });
    await capture(inbox, {
      contentType: 'application/json',
      body: JSON.stringify({ type: 'invoice.paid' }),
    });

    const response = await request(harness.app)
      .get(listUrl(inbox, '?q=payment_intent'))
      .set(...auth(inbox));

    expect(response.body.items).toHaveLength(1);
  });

  it('searches header values', async () => {
    const inbox = await createInbox();
    await capture(inbox, { headers: { 'x-github-event': 'pull_request' } });
    await capture(inbox, { headers: { 'x-other': 'nothing' } });

    const response = await request(harness.app)
      .get(listUrl(inbox, '?q=pull_request'))
      .set(...auth(inbox));

    expect(response.body.items).toHaveLength(1);
  });

  it('does not fail a search because one stored body is binary', async () => {
    // `convert_from(body, 'UTF8')` would raise on these bytes and take the whole query down with it.
    const inbox = await createInbox();
    await capture(inbox, {
      contentType: 'application/octet-stream',
      body: Buffer.from([0xff, 0xfe, 0xfd]),
    });
    await capture(inbox, { contentType: 'application/json', body: '{"findme":true}' });

    const response = await request(harness.app)
      .get(listUrl(inbox, '?q=findme'))
      .set(...auth(inbox));

    expect(response.status).toBe(200);
    expect(response.body.items).toHaveLength(1);
  });

  it('treats search wildcards as literal text', async () => {
    const inbox = await createInbox();
    await capture(inbox, { contentType: 'text/plain', body: 'plain content' });

    // Unescaped, `%` would match every request in the inbox.
    const response = await request(harness.app)
      .get(listUrl(inbox, '?q=%25'))
      .set(...auth(inbox));

    expect(response.status).toBe(200);
    expect(response.body.items).toHaveLength(0);
  });

  it('applies every supplied filter together', async () => {
    const inbox = await createInbox();
    await capture(inbox, { method: 'post', suffix: '/github/push', body: 'alpha' });
    await capture(inbox, { method: 'get', suffix: '/github/push' });
    await capture(inbox, { method: 'post', suffix: '/stripe/charge', body: 'alpha' });

    const response = await request(harness.app)
      .get(listUrl(inbox, '?method=POST&path=github&q=alpha'))
      .set(...auth(inbox));

    expect(response.body.items).toHaveLength(1);
    expect(response.body.items[0].path).toBe('/github/push');
  });

  it('never returns another inbox’s requests', async () => {
    const mine = await createInbox();
    const theirs = await createInbox();
    await capture(theirs, { suffix: '/not-mine' });

    const response = await request(harness.app)
      .get(listUrl(mine))
      .set(...auth(mine));

    expect(response.body.items).toHaveLength(0);
  });

  it('requires a token', async () => {
    const inbox = await createInbox();

    expect((await request(harness.app).get(listUrl(inbox))).status).toBe(401);
  });

  it('rejects a page size above the documented maximum', async () => {
    const inbox = await createInbox();

    const response = await request(harness.app)
      .get(listUrl(inbox, `?limit=${String(LIMITS.requestPageSizeMax + 1)}`))
      .set(...auth(inbox));

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
  });

  it('rejects a malformed cursor', async () => {
    const inbox = await createInbox();

    const response = await request(harness.app)
      .get(listUrl(inbox, '?cursor=not-a-cursor'))
      .set(...auth(inbox));

    expect(response.status).toBe(400);
    expect(response.body.error.message).toBe('Malformed pagination cursor.');
  });

  it('rejects an unknown method filter', async () => {
    const inbox = await createInbox();

    const response = await request(harness.app)
      .get(listUrl(inbox, '?method=TRACE'))
      .set(...auth(inbox));

    expect(response.status).toBe(400);
  });
});

describe('GET /requests/:id', () => {
  it('returns full detail including headers, query, body, and replays', async () => {
    const inbox = await createInbox();
    const requestId = await capture(inbox, {
      suffix: '/github/push?ref=main&tag=a&tag=b',
      contentType: 'application/json',
      headers: { 'x-github-event': 'push' },
      body: JSON.stringify({ ref: 'refs/heads/main' }),
    });

    await harness.prisma.replayAttempt.create({
      data: {
        id: 'rep0000000000000000003a',
        requestId,
        mode: 'DIRECT',
        target: 'https://example.test/hook',
        status: 'SUCCEEDED',
        responseCode: 204,
        durationMs: 12,
        completedAt: new Date(),
      },
    });

    const response = await request(harness.app)
      .get(`${API_BASE_PATH}/requests/${requestId}`)
      .set(...auth(inbox));

    expect(response.status).toBe(200);
    const detail = capturedRequestDetailSchema.parse(response.body);

    expect(detail.path).toBe('/github/push');
    expect(detail.query).toEqual({ ref: 'main', tag: ['a', 'b'] });
    expect(detail.headers['x-github-event']).toBe('push');
    expect(detail.replayCount).toBe(1);
    expect(detail.replays).toHaveLength(1);
    expect(detail.replays[0]).toMatchObject({ status: 'SUCCEEDED', responseCode: 204 });

    expect(detail.body).toMatchObject({
      encoding: 'utf8',
      text: '{"ref":"refs/heads/main"}',
      json: { valid: true },
    });
  });

  it('reports a JSON parse error rather than hiding it', async () => {
    const inbox = await createInbox();
    const requestId = await capture(inbox, {
      contentType: 'application/json',
      body: '{"broken":',
    });

    const response = await request(harness.app)
      .get(`${API_BASE_PATH}/requests/${requestId}`)
      .set(...auth(inbox));

    expect(response.body.body.encoding).toBe('utf8');
    expect(response.body.body.json.valid).toBe(false);
    expect(response.body.body.json.error).toBeTruthy();
  });

  it('returns a binary body as base64', async () => {
    const inbox = await createInbox();
    const payload = Buffer.from([0x00, 0xff, 0xfe, 0x10]);
    const requestId = await capture(inbox, {
      contentType: 'application/octet-stream',
      body: payload,
    });

    const response = await request(harness.app)
      .get(`${API_BASE_PATH}/requests/${requestId}`)
      .set(...auth(inbox));

    expect(response.body.body).toEqual({
      encoding: 'base64',
      size: payload.length,
      base64: payload.toString('base64'),
    });
  });

  it('reports an empty body as empty, not as an empty string', async () => {
    const inbox = await createInbox();
    const requestId = await capture(inbox, { method: 'get' });

    const response = await request(harness.app)
      .get(`${API_BASE_PATH}/requests/${requestId}`)
      .set(...auth(inbox));

    expect(response.body.body).toEqual({ encoding: 'empty', size: 0 });
  });

  it('answers 401 with no token', async () => {
    const inbox = await createInbox();
    const requestId = await capture(inbox);

    const response = await request(harness.app).get(`${API_BASE_PATH}/requests/${requestId}`);

    expect(response.status).toBe(401);
  });

  it('answers 404, not 401, for a request belonging to another inbox', async () => {
    // A 401 here would confirm the id exists, letting a token holder probe outside their own inbox.
    const mine = await createInbox();
    const theirs = await createInbox();
    const foreignRequestId = await capture(theirs);

    const response = await request(harness.app)
      .get(`${API_BASE_PATH}/requests/${foreignRequestId}`)
      .set(...auth(mine));

    expect(response.status).toBe(404);
  });

  it('answers 404 for an id that does not exist', async () => {
    const inbox = await createInbox();

    const response = await request(harness.app)
      .get(`${API_BASE_PATH}/requests/aaaaaaaaaaaaaaaaaaaaaa`)
      .set(...auth(inbox));

    expect(response.status).toBe(404);
  });
});

describe('body decoding', () => {
  const bytes = (value: string): Uint8Array => new TextEncoder().encode(value);

  it('reports no body as empty', () => {
    expect(decodeCapturedBody(null, 'application/json')).toEqual({ encoding: 'empty', size: 0 });
    expect(decodeCapturedBody(new Uint8Array(0), null)).toEqual({ encoding: 'empty', size: 0 });
  });

  it('decodes UTF-8 text even without a helpful content type', () => {
    expect(decodeCapturedBody(bytes('hello ✅'), null)).toMatchObject({
      encoding: 'utf8',
      text: 'hello ✅',
    });
  });

  it('falls back to base64 for bytes that are not valid UTF-8', () => {
    const result = decodeCapturedBody(Uint8Array.from([0xff, 0xfe]), 'application/json');
    expect(result.encoding).toBe('base64');
  });

  it('treats a NUL byte as binary unless the content type claims text', () => {
    expect(decodeCapturedBody(bytes('a\u0000b'), null).encoding).toBe('base64');
    expect(decodeCapturedBody(bytes('a\u0000b'), 'text/plain').encoding).toBe('utf8');
  });

  it.each([
    'application/json',
    'application/json; charset=utf-8',
    'text/plain',
    'application/vnd.api+json',
    'application/xml',
    'application/x-www-form-urlencoded',
  ])('treats %s as textual', (contentType) => {
    expect(decodeCapturedBody(bytes('value'), contentType).encoding).toBe('utf8');
  });
});

describe('escapeLikeTerm', () => {
  it.each([
    ['plain', 'plain'],
    ['100%', '100\\%'],
    ['a_b', 'a\\_b'],
    ['back\\slash', 'back\\\\slash'],
    ['%_\\', '\\%\\_\\\\'],
  ])('escapes %o', (input, expected) => {
    expect(escapeLikeTerm(input)).toBe(expected);
  });
});
