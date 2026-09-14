import {
  LIMITS,
  buildForwardHeaders,
  type QueryMap,
  type ReplayAttemptDto,
} from '@hookscope/shared';
import { validateReplayTarget, type DnsLookup, type ValidatedTarget } from '@hookscope/shared/net';
import type { CapturedRequest, ReplayFailureKind } from '@prisma/client';
import { Agent, request as undiciRequest } from 'undici';

import type { Config } from '../config/env.js';
import type { PrismaClient } from '../db/prisma.js';
import { generateId } from '../security/tokens.js';
import { toReplayDto, toStringMap } from './requestQueryService.js';

export interface ReplayDirectInput {
  readonly capturedRequest: CapturedRequest;
  readonly targetUrl: string;
}

export interface ReplayService {
  replayDirect(input: ReplayDirectInput): Promise<ReplayAttemptDto>;
  /** Returns null when the attempt does not exist or belongs to a different inbox. */
  findAttempt(attemptId: string, inboxId: string): Promise<ReplayAttemptDto | null>;
}

export interface ReplayServiceDependencies {
  readonly prisma: PrismaClient;
  readonly config: Pick<Config, 'REPLAY_TIMEOUT_MS' | 'ALLOW_PRIVATE_REPLAY_TARGETS'>;
  /** Injected in tests so the SSRF guard can be exercised without real DNS. */
  readonly lookup?: DnsLookup;
}

/**
 * Builds the outbound URL.
 *
 * The captured path suffix is appended to the target's own path, so an inbox that receives
 * `/i/{key}/github/push` replayed at `http://localhost:3000/webhooks` arrives at
 * `/webhooks/github/push`. That is what makes a single target able to route by source, and it is what
 * "reproduce the path suffix" has to mean. Captured query parameters are appended to any the target
 * already carries rather than replacing them.
 */
export function buildReplayUrl(target: URL, capturedPath: string, capturedQuery: QueryMap): URL {
  const url = new URL(target.href);

  if (capturedPath.length > 0 && capturedPath !== '/') {
    // Avoid the double slash that naive concatenation produces for a target path ending in '/'.
    url.pathname = `${url.pathname.replace(/\/+$/, '')}/${capturedPath.replace(/^\/+/, '')}`;
  }

  for (const [name, value] of Object.entries(capturedQuery)) {
    for (const single of Array.isArray(value) ? value : [value]) {
      url.searchParams.append(name, single);
    }
  }

  return url;
}

/**
 * Classifies a transport failure.
 *
 * The distinction matters to the person debugging: a timeout means their handler is slow or hung, a
 * connection error means nothing is listening at all.
 */
export function classifyTransportError(error: unknown): {
  readonly failureKind: ReplayFailureKind;
  readonly message: string;
} {
  const name = error instanceof Error ? error.name : '';
  const code =
    typeof (error as { code?: unknown } | null)?.code === 'string'
      ? (error as { code: string }).code
      : '';
  const message = error instanceof Error ? error.message : String(error);

  const timedOut =
    name === 'AbortError' ||
    name === 'TimeoutError' ||
    code === 'UND_ERR_HEADERS_TIMEOUT' ||
    code === 'UND_ERR_BODY_TIMEOUT' ||
    code === 'UND_ERR_CONNECT_TIMEOUT' ||
    code === 'ETIMEDOUT';

  return {
    failureKind: timedOut ? 'TIMEOUT' : 'CONNECTION',
    message: code.length > 0 ? `${code}: ${message}` : message,
  };
}

/**
 * Reads at most `maxChars` of the response, then abandons the rest.
 *
 * A replay target is free to answer with a gigabyte; reading it all to store 8KB would be a denial of
 * service against ourselves.
 */
async function readBoundedText(
  body: AsyncIterable<Uint8Array> & { destroy: (error?: Error) => void },
  maxChars: number,
): Promise<string> {
  const decoder = new TextDecoder('utf-8', { fatal: false });
  let text = '';
  let truncated = false;

  for await (const chunk of body) {
    text += decoder.decode(chunk, { stream: true });
    if (text.length >= maxChars) {
      truncated = true;
      break;
    }
  }

  if (truncated) {
    // Undici requires the body be consumed or destroyed, or the connection leaks.
    body.destroy();
    return text.slice(0, maxChars);
  }

  return `${text}${decoder.decode()}`.slice(0, maxChars);
}

/**
 * Dispatcher pinned to one address.
 *
 * The URL keeps the hostname — so `Host` and TLS SNI are correct without being hand-built — while DNS
 * resolution is replaced by a function that always answers with the address the guard already
 * validated. That closes the rebinding window: a name cannot resolve to a public address during
 * validation and to 127.0.0.1 by the time the socket opens.
 */
function createPinnedAgent(target: ValidatedTarget, timeoutMs: number): Agent {
  return new Agent({
    connect: {
      timeout: timeoutMs,
      lookup: (_hostname, options, callback) => {
        if (options.all === true) {
          callback(null, [{ address: target.address, family: target.family }]);
          return;
        }
        callback(null, target.address, target.family);
      },
    },
    headersTimeout: timeoutMs,
    bodyTimeout: timeoutMs,
    // A replay is a one-shot delivery; keeping the socket alive afterwards serves nothing.
    pipelining: 0,
  });
}

export function createReplayService(deps: ReplayServiceDependencies): ReplayService {
  const { prisma, config } = deps;

  async function complete(
    attemptId: string,
    outcome: {
      status: 'SUCCEEDED' | 'FAILED';
      responseCode?: number;
      responseBody?: string;
      failureKind?: ReplayFailureKind;
      errorMessage?: string;
      durationMs: number;
    },
  ): Promise<ReplayAttemptDto> {
    const updated = await prisma.replayAttempt.update({
      where: { id: attemptId },
      data: {
        status: outcome.status,
        ...(outcome.responseCode !== undefined ? { responseCode: outcome.responseCode } : {}),
        ...(outcome.responseBody !== undefined ? { responseBody: outcome.responseBody } : {}),
        ...(outcome.failureKind !== undefined ? { failureKind: outcome.failureKind } : {}),
        ...(outcome.errorMessage !== undefined
          ? { errorMessage: outcome.errorMessage.slice(0, 1024) }
          : {}),
        durationMs: outcome.durationMs,
        completedAt: new Date(),
      },
    });

    return toReplayDto(updated);
  }

  return {
    async replayDirect(input) {
      const attemptId = generateId();

      // The attempt row is created before anything is dialled, so a refused target still leaves a
      // visible record in the request's replay history rather than failing silently.
      await prisma.replayAttempt.create({
        data: {
          id: attemptId,
          requestId: input.capturedRequest.id,
          mode: 'DIRECT',
          target: input.targetUrl.slice(0, LIMITS.replayTargetMaxLength),
          status: 'PENDING',
        },
      });

      let target: ValidatedTarget;
      try {
        target = await validateReplayTarget(input.targetUrl, {
          allowPrivateTargets: config.ALLOW_PRIVATE_REPLAY_TARGETS,
          ...(deps.lookup !== undefined ? { lookup: deps.lookup } : {}),
        });
      } catch (error) {
        await complete(attemptId, {
          status: 'FAILED',
          failureKind: 'BLOCKED',
          errorMessage: error instanceof Error ? error.message : 'Target refused.',
          durationMs: 0,
        });
        throw error;
      }

      const { headers } = buildForwardHeaders(toStringMap(input.capturedRequest.headers), {
        overrides: {
          // Lets a handler recognise a replay and avoid double-processing the same event.
          'x-hookscope-replay': attemptId,
          'x-hookscope-request-id': input.capturedRequest.id,
        },
      });

      const url = buildReplayUrl(
        target.url,
        input.capturedRequest.path,
        toStringMap(input.capturedRequest.query),
      );

      const agent = createPinnedAgent(target, config.REPLAY_TIMEOUT_MS);
      const startedAt = process.hrtime.bigint();
      const elapsedMs = (): number =>
        Math.max(0, Math.round(Number(process.hrtime.bigint() - startedAt) / 1_000_000));

      try {
        const response = await undiciRequest(url, {
          method: input.capturedRequest.method as 'GET',
          headers,
          ...(input.capturedRequest.body !== null && input.capturedRequest.body.length > 0
            ? { body: Buffer.from(input.capturedRequest.body) }
            : {}),
          dispatcher: agent,
          // Redirects are deliberately not followed. Undici 8 only follows them when the redirect
          // interceptor is installed, which it is not: the address the guard validated is the only one
          // that may be dialled, and a 302 to an internal host would walk straight past the check.
          signal: AbortSignal.timeout(config.REPLAY_TIMEOUT_MS),
        });

        const responseBody = await readBoundedText(
          response.body,
          LIMITS.replayResponseBodyMaxChars,
        );
        const durationMs = elapsedMs();

        // A 2xx is a delivered-and-accepted replay. Anything else reached the target but was not
        // accepted, which for someone debugging their handler is a failure worth surfacing as one.
        const accepted = response.statusCode >= 200 && response.statusCode < 300;

        return await complete(attemptId, {
          status: accepted ? 'SUCCEEDED' : 'FAILED',
          responseCode: response.statusCode,
          responseBody,
          ...(accepted
            ? {}
            : {
                failureKind: 'HTTP_ERROR' as const,
                errorMessage: `Target answered ${String(response.statusCode)}.`,
              }),
          durationMs,
        });
      } catch (error) {
        const { failureKind, message } = classifyTransportError(error);

        return await complete(attemptId, {
          status: 'FAILED',
          failureKind,
          errorMessage: message,
          durationMs: elapsedMs(),
        });
      } finally {
        await agent.close();
      }
    },

    async findAttempt(attemptId, inboxId) {
      const attempt = await prisma.replayAttempt.findUnique({
        where: { id: attemptId },
        include: { request: { select: { inboxId: true } } },
      });

      // Belonging to another inbox is indistinguishable from not existing.
      if (attempt?.request.inboxId !== inboxId) return null;

      return toReplayDto(attempt);
    },
  };
}
