import { randomBytes, randomUUID } from 'node:crypto';

import { PrismaClient, type CapturedRequest, type Prisma } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * Exercises the schema against a real PostgreSQL. The assertions that matter are the ones a mocked
 * database would happily lie about: that BYTEA survives a round trip byte-for-byte, that `seq` comes
 * back as a BigInt and increases, that ordering supports keyset pagination, and that deletes
 * actually cascade.
 */
const prisma = new PrismaClient();

const createdInboxIds: string[] = [];

function newId(): string {
  return randomUUID().replaceAll('-', '').slice(0, 24);
}

async function createInbox(): Promise<string> {
  const id = newId();
  createdInboxIds.push(id);

  await prisma.inbox.create({
    data: {
      id,
      ingestKey: randomBytes(12).toString('hex'),
      tokenHash: randomBytes(32).toString('hex'),
      expiresAt: new Date(Date.now() + 86_400_000),
    },
  });

  return id;
}

async function createRequest(
  inboxId: string,
  overrides: Partial<Prisma.CapturedRequestUncheckedCreateInput> = {},
): Promise<CapturedRequest> {
  return prisma.capturedRequest.create({
    data: {
      id: newId(),
      inboxId,
      method: 'POST',
      path: '/',
      query: {},
      headers: {},
      bodySize: 0,
      sourceIp: '198.18.0.1',
      durationMs: 1,
      ...overrides,
    },
  });
}

beforeAll(async () => {
  await prisma.$connect();
});

afterAll(async () => {
  if (createdInboxIds.length > 0) {
    await prisma.inbox.deleteMany({ where: { id: { in: createdInboxIds } } });
  }
  await prisma.$disconnect();
});

describe('inbox', () => {
  it('stores an inbox with a hashed token and a default request count', async () => {
    const id = await createInbox();
    const inbox = await prisma.inbox.findUniqueOrThrow({ where: { id } });

    expect(inbox.requestCount).toBe(0);
    expect(inbox.lastSeenAt).toBeNull();
    expect(inbox.name).toBeNull();
    // The column is CHAR(64): a SHA-256 hex digest and nothing longer.
    expect(inbox.tokenHash).toHaveLength(64);
  });

  it('enforces a unique ingest key', async () => {
    const existingId = await createInbox();
    const existing = await prisma.inbox.findUniqueOrThrow({ where: { id: existingId } });

    await expect(
      prisma.inbox.create({
        data: {
          id: newId(),
          ingestKey: existing.ingestKey,
          tokenHash: randomBytes(32).toString('hex'),
          expiresAt: new Date(Date.now() + 86_400_000),
        },
      }),
    ).rejects.toThrow(/unique constraint/i);
  });
});

describe('captured_request', () => {
  it('round-trips a raw body byte-for-byte', async () => {
    const inboxId = await createInbox();
    // Bytes that are not valid UTF-8, so any accidental text conversion would corrupt them.
    const body = Uint8Array.from([0x00, 0x01, 0xfd, 0xfe, 0xff, 0x7b, 0x7d]);

    const created = await createRequest(inboxId, {
      path: '/github/push',
      query: { ref: 'main', tags: ['a', 'b'] },
      headers: { 'content-type': 'application/octet-stream' },
      body,
      bodySize: body.length,
      contentType: 'application/octet-stream',
      sourceIp: '2001:db8::1',
      durationMs: 3,
    });

    const stored = await prisma.capturedRequest.findUniqueOrThrow({ where: { id: created.id } });

    expect(stored.body).not.toBeNull();
    expect(Array.from(stored.body ?? [])).toEqual(Array.from(body));
    expect(stored.bodySize).toBe(body.length);
    expect(stored.query).toEqual({ ref: 'main', tags: ['a', 'b'] });
    // An IPv6 literal has to fit the column.
    expect(stored.sourceIp).toBe('2001:db8::1');
  });

  it('accepts a null body for a request that had none', async () => {
    const inboxId = await createInbox();
    const created = await createRequest(inboxId, { method: 'GET' });

    expect(created.body).toBeNull();
    expect(created.contentType).toBeNull();
  });

  it('assigns an increasing BigInt sequence', async () => {
    const inboxId = await createInbox();

    const sequences: bigint[] = [];
    for (let index = 0; index < 3; index += 1) {
      const created = await createRequest(inboxId, { path: `/n/${String(index)}` });
      sequences.push(created.seq);
    }

    const [first, second, third] = sequences;
    expect(typeof first).toBe('bigint');
    expect(second).toBeGreaterThan(first ?? 0n);
    expect(third).toBeGreaterThan(second ?? 0n);
  });

  it('orders newest-first by sequence, which is what keyset pagination relies on', async () => {
    const inboxId = await createInbox();

    for (let index = 0; index < 5; index += 1) {
      await createRequest(inboxId, { path: `/p/${String(index)}` });
    }

    const firstPage = await prisma.capturedRequest.findMany({
      where: { inboxId },
      orderBy: { seq: 'desc' },
      take: 2,
    });

    expect(firstPage.map((row) => row.path)).toEqual(['/p/4', '/p/3']);

    const cursor = firstPage.at(-1)?.seq ?? 0n;
    const secondPage = await prisma.capturedRequest.findMany({
      where: { inboxId, seq: { lt: cursor } },
      orderBy: { seq: 'desc' },
      take: 2,
    });

    // No overlap with the first page and no gap between them.
    expect(secondPage.map((row) => row.path)).toEqual(['/p/2', '/p/1']);
  });

  it('rejects a path longer than the column allows rather than truncating it', async () => {
    const inboxId = await createInbox();

    await expect(createRequest(inboxId, { path: `/${'x'.repeat(2048)}` })).rejects.toThrow();
  });
});

describe('replay_attempt', () => {
  it('defaults to PENDING so agent work is queued rather than assumed done', async () => {
    const inboxId = await createInbox();
    const request = await createRequest(inboxId);

    const attempt = await prisma.replayAttempt.create({
      data: {
        id: newId(),
        requestId: request.id,
        mode: 'AGENT',
        target: 'http://localhost:3000/webhooks',
      },
    });

    expect(attempt.status).toBe('PENDING');
    expect(attempt.completedAt).toBeNull();
    expect(attempt.failureKind).toBeNull();
  });

  it('accepts every failure kind in the enum', async () => {
    const inboxId = await createInbox();
    const request = await createRequest(inboxId);

    const kinds = ['TIMEOUT', 'CONNECTION', 'BLOCKED', 'HTTP_ERROR', 'AGENT_ERROR'] as const;

    for (const failureKind of kinds) {
      const attempt = await prisma.replayAttempt.create({
        data: {
          id: newId(),
          requestId: request.id,
          mode: 'AGENT',
          target: 'http://localhost:3000/webhooks',
          status: 'FAILED',
          failureKind,
          errorMessage: 'simulated',
          durationMs: 12,
          completedAt: new Date(),
        },
      });

      expect(attempt.failureKind).toBe(failureKind);
    }
  });

  it('caps the stored response body, so truncation is the service’s job', async () => {
    const inboxId = await createInbox();
    const request = await createRequest(inboxId);

    await expect(
      prisma.replayAttempt.create({
        data: {
          id: newId(),
          requestId: request.id,
          mode: 'DIRECT',
          target: 'https://example.test/hook',
          status: 'SUCCEEDED',
          responseCode: 200,
          responseBody: 'x'.repeat(8193),
          durationMs: 5,
          completedAt: new Date(),
        },
      }),
    ).rejects.toThrow();
  });
});

describe('cascade deletes', () => {
  it('removes captured requests, replays, and agent sessions with the inbox', async () => {
    const inboxId = await createInbox();
    const request = await createRequest(inboxId);

    const replay = await prisma.replayAttempt.create({
      data: {
        id: newId(),
        requestId: request.id,
        mode: 'DIRECT',
        target: 'https://example.test/hook',
      },
    });

    const session = await prisma.agentSession.create({
      data: {
        id: newId(),
        inboxId,
        target: 'http://localhost:3000/webhooks',
        methods: ['POST'],
      },
    });

    expect(session.methods).toEqual(['POST']);
    expect(session.disconnectedAt).toBeNull();

    // Retention pruning relies on this being a single delete per inbox.
    await prisma.inbox.delete({ where: { id: inboxId } });

    expect(await prisma.capturedRequest.findUnique({ where: { id: request.id } })).toBeNull();
    expect(await prisma.replayAttempt.findUnique({ where: { id: replay.id } })).toBeNull();
    expect(await prisma.agentSession.findUnique({ where: { id: session.id } })).toBeNull();
  });
});
