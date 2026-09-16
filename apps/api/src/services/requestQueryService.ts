import {
  decodeCursor,
  encodeCursor,
  type CaptureMethod,
  type CapturedBodyDto,
  type CapturedRequestDetailDto,
  type CapturedRequestSummaryDto,
  type ListRequestsResponse,
  type ReplayAttemptDto,
  type RequestCapturedEvent,
} from '@hookscope/shared';
import { Prisma } from '@prisma/client';
import type { CapturedRequest, ReplayAttempt } from '@prisma/client';

import type { PrismaClient } from '../db/prisma.js';

export interface ListRequestsParams {
  readonly inboxId: string;
  readonly limit: number;
  readonly cursor?: string;
  readonly method?: CaptureMethod;
  /** Substring match against the captured path suffix. */
  readonly path?: string;
  /** Free-text term matched against path, headers, and body text. */
  readonly q?: string;
}

export interface RequestQueryService {
  list(params: ListRequestsParams): Promise<ListRequestsResponse>;
  /** Returns null when the id does not exist or belongs to a different inbox. */
  detail(requestId: string, inboxId: string): Promise<CapturedRequestDetailDto | null>;
  detailFromCaptured(request: CapturedRequest): Promise<CapturedRequestDetailDto>;
  /** Highest sequence stored for an inbox, or 0n when it has received nothing. */
  latestSeq(inboxId: string): Promise<bigint>;
  /**
   * Events a resuming stream missed, oldest first so they can be replayed in the order they happened.
   */
  backlogAfter(
    inboxId: string,
    afterSeq: bigint,
    limit: number,
  ): Promise<readonly RequestCapturedEvent[]>;
  /** Most recent events, returned oldest first for agent backfill delivery. */
  recent(inboxId: string, limit: number): Promise<readonly RequestCapturedEvent[]>;
}

/**
 * `%` and `_` are wildcards in `ILIKE`, so a search term containing either would quietly match far
 * more than the user asked for — a term of `%` would match every request.
 */
export function escapeLikeTerm(term: string): string {
  return term.replace(/[\\%_]/g, (character) => `\\${character}`);
}

const TEXTUAL_CONTENT_TYPE =
  /^(?:text\/|application\/(?:json|xml|javascript|ecmascript|graphql|x-www-form-urlencoded|csp-report)|application\/[\w.+-]*\+(?:json|xml))/i;

const strictUtf8 = new TextDecoder('utf-8', { fatal: true });

/**
 * Chooses how a stored body crosses the wire.
 *
 * Textual content comes back as text so the dashboard can show and pretty-print it; anything else
 * comes back base64 so binary payloads survive the JSON round trip intact. When the content type is
 * absent or unhelpful — which is common — the bytes themselves decide: if they are valid UTF-8 they
 * are treated as text, because a developer looking at a payload wants to read it.
 */
export function decodeCapturedBody(
  body: Uint8Array | null,
  contentType: string | null,
): CapturedBodyDto {
  if (body === null || body.length === 0) {
    return { encoding: 'empty', size: 0 };
  }

  const claimsText = contentType !== null && TEXTUAL_CONTENT_TYPE.test(contentType);

  let text: string;
  try {
    text = strictUtf8.decode(body);
  } catch {
    // Not valid UTF-8, so it cannot be shown as text whatever the header claimed.
    return { encoding: 'base64', size: body.length, base64: Buffer.from(body).toString('base64') };
  }

  // A NUL byte means binary in practice, even when the bytes happen to decode.
  if (!claimsText && text.includes('\u0000')) {
    return { encoding: 'base64', size: body.length, base64: Buffer.from(body).toString('base64') };
  }

  return {
    encoding: 'utf8',
    size: body.length,
    text,
    json: parseJsonVerdict(text),
  };
}

/**
 * Whether the text parses as JSON, and why not if it does not. Reported for every textual body: the
 * dashboard needs it for JSON payloads, and for anything else it simply goes unused.
 */
function parseJsonVerdict(text: string): { valid: true } | { valid: false; error: string } {
  try {
    JSON.parse(text);
    return { valid: true };
  } catch (error) {
    return {
      valid: false,
      error: error instanceof Error ? error.message : 'Body is not valid JSON.',
    };
  }
}

/**
 * Reads a stored JSON column back into the flat name → value(s) shape the contract publishes.
 *
 * Validated rather than asserted: the column is `Json`, so its type says nothing about its contents,
 * and a cast would only be a promise the compiler cannot check.
 */
export function toStringMap(
  value: Prisma.JsonValue,
): Record<string, string | [string, ...string[]]> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};

  const normalized: Record<string, string | [string, ...string[]]> = {};

  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === 'string') {
      normalized[key] = entry;
      continue;
    }

    if (Array.isArray(entry)) {
      const [first, ...rest] = entry.filter((item): item is string => typeof item === 'string');
      if (first !== undefined) {
        normalized[key] = rest.length === 0 ? first : [first, ...rest];
      }
    }
  }

  return normalized;
}

export function toReplayDto(row: ReplayAttempt): ReplayAttemptDto {
  return {
    id: row.id,
    requestId: row.requestId,
    mode: row.mode,
    target: row.target,
    status: row.status,
    responseCode: row.responseCode,
    responseBody: row.responseBody,
    failureKind: row.failureKind,
    errorMessage: row.errorMessage,
    durationMs: row.durationMs,
    createdAt: row.createdAt.toISOString(),
    completedAt: row.completedAt?.toISOString() ?? null,
  };
}

/** Shape returned by the list query. `COUNT(*)` comes back as a PostgreSQL bigint. */
interface SummaryRow {
  readonly id: string;
  readonly seq: bigint;
  readonly inboxId: string;
  readonly method: string;
  readonly path: string;
  readonly bodySize: number;
  readonly contentType: string | null;
  readonly sourceIp: string;
  readonly receivedAt: Date;
  readonly durationMs: number;
  readonly replayCount: bigint;
}

function toSummaryDto(row: SummaryRow): CapturedRequestSummaryDto {
  return {
    id: row.id,
    inboxId: row.inboxId,
    // bigint does not survive JSON, so the sequence travels as a decimal string.
    seq: row.seq.toString(),
    // Only the seven accepted methods can ever be stored, and the response schema re-checks it.
    method: row.method as CaptureMethod,
    path: row.path,
    bodySize: row.bodySize,
    contentType: row.contentType,
    sourceIp: row.sourceIp,
    receivedAt: row.receivedAt.toISOString(),
    durationMs: row.durationMs,
    replayCount: Number(row.replayCount),
  };
}

export function createRequestQueryService(prisma: PrismaClient): RequestQueryService {
  return {
    async list(params) {
      const conditions: Prisma.Sql[] = [Prisma.sql`r."inboxId" = ${params.inboxId}`];

      if (params.cursor !== undefined) {
        // Strictly less-than on a gapless, tie-free sequence: the reason keyset pagination here cannot
        // skip or repeat a row even while new requests are arriving between pages.
        conditions.push(Prisma.sql`r.seq < ${decodeCursor(params.cursor)}`);
      }

      if (params.method !== undefined) {
        conditions.push(Prisma.sql`r.method = ${params.method}`);
      }

      if (params.path !== undefined && params.path.length > 0) {
        const pattern = `%${escapeLikeTerm(params.path)}%`;
        conditions.push(Prisma.sql`r.path ILIKE ${pattern} ESCAPE '\\'`);
      }

      if (params.q !== undefined && params.q.length > 0) {
        const pattern = `%${escapeLikeTerm(params.q)}%`;
        // `encode(body, 'escape')` rather than `convert_from(body, 'UTF8')`: the latter raises an error
        // on bytes that are not valid UTF-8, which would make a search fail outright because one
        // stored payload happened to be binary.
        //
        // This is a sequential scan with no full-text index. At the per-inbox cap of a few hundred rows
        // that is the right trade; a larger corpus would want a tsvector column.
        conditions.push(
          Prisma.sql`(
            r.path ILIKE ${pattern} ESCAPE '\\'
            OR r.headers::text ILIKE ${pattern} ESCAPE '\\'
            OR (r.body IS NOT NULL AND encode(r.body, 'escape') ILIKE ${pattern} ESCAPE '\\')
          )`,
        );
      }

      // One extra row is fetched purely to learn whether another page exists, without a second COUNT
      // query over the same predicate.
      const rows = await prisma.$queryRaw<SummaryRow[]>`
        SELECT
          r.id,
          r.seq,
          r."inboxId",
          r.method,
          r.path,
          r."bodySize",
          r."contentType",
          r."sourceIp",
          r."receivedAt",
          r."durationMs",
          (SELECT COUNT(*) FROM replay_attempt a WHERE a."requestId" = r.id) AS "replayCount"
        FROM captured_request r
        WHERE ${Prisma.join(conditions, ' AND ')}
        ORDER BY r.seq DESC
        LIMIT ${params.limit + 1}
      `;

      const hasMore = rows.length > params.limit;
      const page = hasMore ? rows.slice(0, params.limit) : rows;
      const last = page.at(-1);

      return {
        items: page.map(toSummaryDto),
        nextCursor: hasMore && last !== undefined ? encodeCursor(last.seq) : null,
        hasMore,
      };
    },

    async detail(requestId, inboxId) {
      const row = await prisma.capturedRequest.findUnique({
        where: { id: requestId },
        include: { replays: { orderBy: { createdAt: 'desc' } } },
      });

      // Belonging to a different inbox is indistinguishable from not existing, so a token cannot be
      // used to probe for request ids outside its own inbox.
      if (row?.inboxId !== inboxId) return null;

      return toDetailDto(row, row.replays);
    },

    async detailFromCaptured(request) {
      const replays = await prisma.replayAttempt.findMany({
        where: { requestId: request.id },
        orderBy: { createdAt: 'desc' },
      });
      return toDetailDto(request, replays);
    },

    async latestSeq(inboxId) {
      const newest = await prisma.capturedRequest.findFirst({
        where: { inboxId },
        orderBy: { seq: 'desc' },
        select: { seq: true },
      });

      return newest?.seq ?? 0n;
    },

    async backlogAfter(inboxId, afterSeq, limit) {
      // Ascending, unlike every other listing: a resuming client needs the missed events in the order
      // they occurred so its own view ends up in the same state as one that never disconnected.
      const rows = await prisma.capturedRequest.findMany({
        where: { inboxId, seq: { gt: afterSeq } },
        orderBy: { seq: 'asc' },
        take: limit,
        select: {
          id: true,
          seq: true,
          inboxId: true,
          method: true,
          path: true,
          bodySize: true,
          contentType: true,
          sourceIp: true,
          receivedAt: true,
          durationMs: true,
          _count: { select: { replays: true } },
        },
      });

      return rows.map((row) => ({
        inboxId: row.inboxId,
        requestId: row.id,
        seq: row.seq.toString(),
        method: row.method as CaptureMethod,
        path: row.path,
        bodySize: row.bodySize,
        contentType: row.contentType,
        sourceIp: row.sourceIp,
        receivedAt: row.receivedAt.toISOString(),
        durationMs: row.durationMs,
        replayCount: row._count.replays,
      }));
    },

    async recent(inboxId, limit) {
      if (limit === 0) return [];

      const rows = await prisma.capturedRequest.findMany({
        where: { inboxId },
        orderBy: { seq: 'desc' },
        take: limit,
        select: {
          id: true,
          seq: true,
          inboxId: true,
          method: true,
          path: true,
          bodySize: true,
          contentType: true,
          sourceIp: true,
          receivedAt: true,
          durationMs: true,
          _count: { select: { replays: true } },
        },
      });

      return rows.reverse().map((row) => ({
        inboxId: row.inboxId,
        requestId: row.id,
        seq: row.seq.toString(),
        method: row.method as CaptureMethod,
        path: row.path,
        bodySize: row.bodySize,
        contentType: row.contentType,
        sourceIp: row.sourceIp,
        receivedAt: row.receivedAt.toISOString(),
        durationMs: row.durationMs,
        replayCount: row._count.replays,
      }));
    },
  };
}

export function toDetailDto(
  row: CapturedRequest,
  replays: readonly ReplayAttempt[],
): CapturedRequestDetailDto {
  return {
    ...toSummaryDto({
      id: row.id,
      seq: row.seq,
      inboxId: row.inboxId,
      method: row.method,
      path: row.path,
      bodySize: row.bodySize,
      contentType: row.contentType,
      sourceIp: row.sourceIp,
      receivedAt: row.receivedAt,
      durationMs: row.durationMs,
      replayCount: BigInt(replays.length),
    }),
    query: toStringMap(row.query),
    headers: toStringMap(row.headers),
    body: decodeCapturedBody(row.body, row.contentType),
    replays: replays.map(toReplayDto),
  };
}
