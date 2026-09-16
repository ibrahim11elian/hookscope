import type { CaptureMethod, HeaderMap, QueryMap } from '@hookscope/shared';
import type { Inbox } from '@prisma/client';

import type { Config } from '../config/env.js';
import type { PrismaClient } from '../db/prisma.js';
import type { Metrics } from '../observability/metrics.js';
import { publishEvent } from '../events/channel.js';
import { requestCapturedEvent } from '../events/types.js';
import { generateId } from '../security/tokens.js';

export interface CaptureInput {
  readonly inbox: Inbox;
  readonly method: CaptureMethod;
  /** Path suffix after the ingest key, always beginning with `/`. */
  readonly path: string;
  readonly query: QueryMap;
  readonly headers: HeaderMap;
  /** The provider's exact bytes, or null when the request carried no body. */
  readonly body: Uint8Array | null;
  readonly contentType: string | null;
  readonly sourceIp: string;
  readonly durationMs: number;
}

export interface CaptureResult {
  readonly id: string;
  readonly seq: bigint;
  readonly receivedAt: Date;
  /** How many old requests were evicted to stay inside the per-inbox cap. */
  readonly evicted: number;
}

export interface CaptureService {
  capture(input: CaptureInput): Promise<CaptureResult>;
}

export interface CaptureServiceDependencies {
  readonly prisma: PrismaClient;
  readonly config: Pick<Config, 'INBOX_MAX_REQUESTS'>;
  readonly metrics?: Metrics;
}

/**
 * Copies the body into a freshly owned buffer.
 *
 * Two reasons. Prisma's `Bytes` input requires a `Uint8Array` backed by a plain `ArrayBuffer`, and a
 * Node `Buffer` can be a view onto a larger shared allocation — persisting such a view risks writing
 * bytes that belong to another request.
 */
function toStorableBytes(body: Uint8Array): Uint8Array<ArrayBuffer> {
  const owned = new Uint8Array(body.byteLength);
  owned.set(body);
  return owned;
}

export function createCaptureService(deps: CaptureServiceDependencies): CaptureService {
  const { prisma, config } = deps;
  const cap = config.INBOX_MAX_REQUESTS;

  return {
    async capture(input) {
      // One transaction so a capture is either fully recorded — row, counter, activity timestamp, and
      // any eviction — or not at all. A crash between the insert and the counter update would
      // otherwise leave the inbox permanently miscounted.
      const captured = await prisma.$transaction(async (tx) => {
        const created = await tx.capturedRequest.create({
          data: {
            id: generateId(),
            inboxId: input.inbox.id,
            method: input.method,
            path: input.path,
            query: input.query,
            headers: input.headers,
            ...(input.body !== null ? { body: toStorableBytes(input.body) } : {}),
            bodySize: input.body?.length ?? 0,
            ...(input.contentType !== null ? { contentType: input.contentType } : {}),
            sourceIp: input.sourceIp,
            durationMs: input.durationMs,
          },
          select: { id: true, seq: true, receivedAt: true },
        });

        // `increment` is applied by the database, so concurrent captures cannot lose a count the way a
        // read-modify-write would.
        const updated = await tx.inbox.update({
          where: { id: input.inbox.id },
          data: { requestCount: { increment: 1 }, lastSeenAt: created.receivedAt },
          select: { requestCount: true },
        });

        let evicted = 0;

        if (updated.requestCount > cap) {
          const overflow = updated.requestCount - cap;

          // Oldest-first eviction rather than refusing the request: a debugging inbox that silently
          // stops accepting webhooks is far more confusing than one that forgets old ones.
          evicted = await tx.$executeRaw`
            DELETE FROM captured_request
            WHERE id IN (
              SELECT id
              FROM captured_request
              WHERE "inboxId" = ${input.inbox.id}
              ORDER BY seq ASC
              LIMIT ${overflow}
            )`;

          // Two concurrent captures can both see an overflow and both evict, so the counter is
          // recomputed from the rows rather than assumed to equal the cap.
          const actual = await tx.capturedRequest.count({ where: { inboxId: input.inbox.id } });
          await tx.inbox.update({
            where: { id: input.inbox.id },
            data: { requestCount: actual },
          });
        }

        // Published inside the transaction on purpose: `pg_notify` is transactional, so the event
        // fires only if this capture commits and never if it rolls back. No outbox table, no
        // post-commit hook, and no possibility of announcing a request that was not stored.
        await publishEvent(
          tx,
          requestCapturedEvent({
            inboxId: input.inbox.id,
            requestId: created.id,
            seq: created.seq.toString(),
            method: input.method,
            path: input.path,
            bodySize: input.body?.length ?? 0,
            contentType: input.contentType,
            sourceIp: input.sourceIp,
            receivedAt: created.receivedAt.toISOString(),
            durationMs: input.durationMs,
            replayCount: 0,
          }),
        );

        return {
          id: created.id,
          seq: created.seq,
          receivedAt: created.receivedAt,
          evicted,
        };
      });
      deps.metrics?.capturedRequests.inc();
      return captured;
    },
  };
}
