import {
  API_BASE_PATH,
  ERROR_CODES,
  LIMITS,
  createInboxResponseSchema,
  inboxSchema,
} from '@hookscope/shared';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { hashToken } from '../src/security/tokens.js';
import { createTestHarness, type TestHarness } from './helpers/testApp.js';

let harness: TestHarness;
const createdIds: string[] = [];

interface CreatedInbox {
  readonly id: string;
  readonly token: string;
  readonly ingestKey: string;
}

async function createInbox(name?: string): Promise<CreatedInbox> {
  const response = await request(harness.app)
    .post(`${API_BASE_PATH}/inboxes`)
    .send(name === undefined ? {} : { name });

  expect(response.status).toBe(201);
  const parsed = createInboxResponseSchema.parse(response.body);
  createdIds.push(parsed.inbox.id);

  return { id: parsed.inbox.id, token: parsed.token, ingestKey: parsed.inbox.ingestKey };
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

describe('POST /inboxes', () => {
  it('creates an inbox and returns the token exactly once', async () => {
    const response = await request(harness.app).post(`${API_BASE_PATH}/inboxes`).send({});

    expect(response.status).toBe(201);
    const parsed = createInboxResponseSchema.parse(response.body);
    createdIds.push(parsed.inbox.id);

    expect(parsed.token).toHaveLength(43);
    expect(parsed.inbox.requestCount).toBe(0);
    expect(parsed.inbox.lastSeenAt).toBeNull();
    expect(parsed.inbox.name).toBeNull();
    expect(response.headers.location).toBe(`${API_BASE_PATH}/inboxes/${parsed.inbox.id}`);

    // Fetching the inbox afterwards must never hand the token back.
    const fetched = await request(harness.app)
      .get(`${API_BASE_PATH}/inboxes/${parsed.inbox.id}`)
      .set('authorization', `Bearer ${parsed.token}`);

    expect(fetched.status).toBe(200);
    expect(fetched.body).not.toHaveProperty('token');
  });

  it('builds a capture URL from the configured public origin', async () => {
    const created = await createInbox();

    const fetched = await request(harness.app)
      .get(`${API_BASE_PATH}/inboxes/${created.id}`)
      .set('authorization', `Bearer ${created.token}`);

    expect(fetched.body.captureUrl).toBe(
      `${harness.config.PUBLIC_BASE_URL}/i/${created.ingestKey}`,
    );
  });

  it('stores only a hash of the token, never the token', async () => {
    const created = await createInbox();
    const row = await harness.prisma.inbox.findUniqueOrThrow({ where: { id: created.id } });

    expect(row.tokenHash.trim()).toBe(hashToken(created.token));
    expect(row.tokenHash).not.toContain(created.token);
    expect(JSON.stringify(row)).not.toContain(created.token);
  });

  it('sets an expiry from the configured retention window', async () => {
    const created = await createInbox();
    const row = await harness.prisma.inbox.findUniqueOrThrow({ where: { id: created.id } });

    const expectedMs = harness.config.INBOX_TTL_HOURS * 60 * 60 * 1000;
    const actualMs = row.expiresAt.getTime() - row.createdAt.getTime();

    expect(Math.abs(actualMs - expectedMs)).toBeLessThan(5000);
  });

  it('never repeats an ingest key or a token across inboxes', async () => {
    const [first, second] = await Promise.all([createInbox(), createInbox()]);

    expect(first.ingestKey).not.toBe(second.ingestKey);
    expect(first.token).not.toBe(second.token);
    expect(first.id).not.toBe(second.id);
  });

  it('accepts and trims a name', async () => {
    const created = await createInbox('  Stripe test  ');

    const fetched = await request(harness.app)
      .get(`${API_BASE_PATH}/inboxes/${created.id}`)
      .set('authorization', `Bearer ${created.token}`);

    expect(fetched.body.name).toBe('Stripe test');
  });

  it('rejects a name past the documented limit', async () => {
    const response = await request(harness.app)
      .post(`${API_BASE_PATH}/inboxes`)
      .send({ name: 'n'.repeat(LIMITS.inboxNameMaxLength + 1) });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
    expect(response.body.error.details[0].path).toBe('name');
  });

  it('rejects a non-string name', async () => {
    const response = await request(harness.app).post(`${API_BASE_PATH}/inboxes`).send({ name: 42 });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
  });

  it('rate limits creation per client address', async () => {
    // A dedicated harness so the limiter starts empty and the low limit does not affect other tests.
    const limited = createTestHarness({ INBOX_CREATE_RATE_PER_HOUR: '2' });

    try {
      const first = await request(limited.app).post(`${API_BASE_PATH}/inboxes`).send({});
      const second = await request(limited.app).post(`${API_BASE_PATH}/inboxes`).send({});
      const third = await request(limited.app).post(`${API_BASE_PATH}/inboxes`).send({});

      createdIds.push(first.body.inbox.id, second.body.inbox.id);

      expect(first.status).toBe(201);
      expect(second.status).toBe(201);
      expect(third.status).toBe(429);
      expect(third.body.error.code).toBe(ERROR_CODES.RATE_LIMITED);
      expect(Number(third.headers['retry-after'])).toBeGreaterThan(0);
      expect(third.headers['ratelimit-remaining']).toBe('0');
    } finally {
      await limited.dispose();
    }
  });
});

describe('GET /inboxes/:id', () => {
  it('returns the inbox for a valid token', async () => {
    const created = await createInbox('named');

    const response = await request(harness.app)
      .get(`${API_BASE_PATH}/inboxes/${created.id}`)
      .set('authorization', `Bearer ${created.token}`);

    expect(response.status).toBe(200);
    expect(inboxSchema.safeParse(response.body).success).toBe(true);
    expect(response.body.id).toBe(created.id);
  });

  it('never exposes the token hash', async () => {
    const created = await createInbox();

    const response = await request(harness.app)
      .get(`${API_BASE_PATH}/inboxes/${created.id}`)
      .set('authorization', `Bearer ${created.token}`);

    // The response schema acts as an allowlist, so an added column cannot leak by accident.
    expect(response.body).not.toHaveProperty('tokenHash');
    expect(Object.keys(response.body).sort()).toEqual([
      'captureUrl',
      'createdAt',
      'expiresAt',
      'id',
      'ingestKey',
      'lastSeenAt',
      'name',
      'requestCount',
    ]);
  });
});

describe('authorisation', () => {
  it('rejects a request with no Authorization header', async () => {
    const created = await createInbox();

    const response = await request(harness.app).get(`${API_BASE_PATH}/inboxes/${created.id}`);

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe(ERROR_CODES.UNAUTHORIZED);
  });

  it.each([
    ['a wrong token', 'Bearer aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'],
    ['the wrong scheme', 'Basic dXNlcjpwYXNz'],
    ['a malformed header', 'Bearer'],
    ['an empty token', 'Bearer '],
  ])('rejects %s', async (_label, header) => {
    const created = await createInbox();

    const response = await request(harness.app)
      .get(`${API_BASE_PATH}/inboxes/${created.id}`)
      .set('authorization', header);

    expect(response.status).toBe(401);
  });

  it("rejects another inbox's token", async () => {
    const [first, second] = await Promise.all([createInbox(), createInbox()]);

    const response = await request(harness.app)
      .get(`${API_BASE_PATH}/inboxes/${first.id}`)
      .set('authorization', `Bearer ${second.token}`);

    expect(response.status).toBe(401);
  });

  it('answers 401, not 404, for an inbox that does not exist', async () => {
    // Distinguishing the two would turn the endpoint into an oracle for which inbox ids are real, and
    // inbox ids appear in dashboard URLs.
    const created = await createInbox();

    const missing = await request(harness.app)
      .get(`${API_BASE_PATH}/inboxes/aaaaaaaaaaaaaaaaaaaaaa`)
      .set('authorization', `Bearer ${created.token}`);

    expect(missing.status).toBe(401);
    expect(missing.body.error.message).not.toMatch(/not found|does not exist/i);
  });

  it('returns no inbox data in a rejection body', async () => {
    const created = await createInbox('secret-name');

    const response = await request(harness.app)
      .get(`${API_BASE_PATH}/inboxes/${created.id}`)
      .set('authorization', 'Bearer wrong-token-value-here-padded-out-to-length');

    expect(JSON.stringify(response.body)).not.toContain('secret-name');
    expect(JSON.stringify(response.body)).not.toContain(created.ingestKey);
  });
});

describe('DELETE /inboxes/:id', () => {
  it('deletes the inbox and its captured data', async () => {
    const created = await createInbox();

    const captured = await harness.prisma.capturedRequest.create({
      data: {
        id: 'del000000000000000000ab',
        inboxId: created.id,
        method: 'POST',
        path: '/',
        query: {},
        headers: {},
        bodySize: 0,
        sourceIp: '198.18.0.1',
        durationMs: 1,
      },
    });

    const response = await request(harness.app)
      .delete(`${API_BASE_PATH}/inboxes/${created.id}`)
      .set('authorization', `Bearer ${created.token}`);

    expect(response.status).toBe(204);
    expect(response.text).toBe('');

    expect(await harness.prisma.inbox.findUnique({ where: { id: created.id } })).toBeNull();
    expect(
      await harness.prisma.capturedRequest.findUnique({ where: { id: captured.id } }),
    ).toBeNull();
  });

  it('requires the token', async () => {
    const created = await createInbox();

    const response = await request(harness.app).delete(`${API_BASE_PATH}/inboxes/${created.id}`);

    expect(response.status).toBe(401);
    expect(await harness.prisma.inbox.findUnique({ where: { id: created.id } })).not.toBeNull();
  });

  it('is not repeatable: a second delete is unauthorised, not a 500', async () => {
    const created = await createInbox();

    const first = await request(harness.app)
      .delete(`${API_BASE_PATH}/inboxes/${created.id}`)
      .set('authorization', `Bearer ${created.token}`);
    const second = await request(harness.app)
      .delete(`${API_BASE_PATH}/inboxes/${created.id}`)
      .set('authorization', `Bearer ${created.token}`);

    expect(first.status).toBe(204);
    expect(second.status).toBe(401);
  });
});
