import { hostname } from 'node:os';

import {
  STREAM_EVENTS,
  computeBackoffMs,
  capturedRequestDetailSchema,
  reportDeliveryResponseSchema,
  type ReplayRequestedEvent,
  type RequestCapturedEvent,
} from '@hookscope/shared';

import { deliver } from '../lib/deliver.js';
import { parseSse, type SseMessage } from '../lib/stream.js';

export interface ForwardOptions {
  readonly apiUrl: string;
  readonly inboxId: string;
  readonly token: string;
  readonly target: string;
  readonly backfill: number;
  readonly methods: readonly string[];
}

const authHeaders = (token: string) => ({ authorization: `Bearer ${token}` });

class HookscopeApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'HookscopeApiError';
  }
}

async function checkedJson<T>(response: Response, parse: (value: unknown) => T): Promise<T> {
  const payload: unknown = await response.json();
  if (!response.ok)
    throw new HookscopeApiError(
      response.status,
      `Hookscope API returned ${String(response.status)}: ${JSON.stringify(payload)}`,
    );
  return parse(payload);
}

async function register(options: ForwardOptions): Promise<string> {
  const response = await fetch(`${options.apiUrl}/api/v1/agent/sessions`, {
    method: 'POST',
    headers: { ...authHeaders(options.token), 'content-type': 'application/json' },
    body: JSON.stringify({
      inboxId: options.inboxId,
      target: options.target,
      ...(options.methods.length > 0 ? { methods: options.methods } : {}),
      // Shown in the dashboard next to Replay. Shells rarely export HOSTNAME, so ask the OS.
      label: hostname().slice(0, 80) || 'local agent',
    }),
  });
  const payload = await checkedJson(response, (value) => value as { sessionId: string });
  return payload.sessionId;
}

async function requestDetail(options: ForwardOptions, requestId: string) {
  const response = await fetch(`${options.apiUrl}/api/v1/requests/${requestId}`, {
    headers: authHeaders(options.token),
  });
  return checkedJson(response, (value) => capturedRequestDetailSchema.parse(value));
}

async function report(options: ForwardOptions, outcome: Awaited<ReturnType<typeof deliver>>) {
  const response = await fetch(`${options.apiUrl}/api/v1/agent/deliveries`, {
    method: 'POST',
    headers: { ...authHeaders(options.token), 'content-type': 'application/json' },
    body: JSON.stringify(outcome),
  });
  return checkedJson(response, (value) => reportDeliveryResponseSchema.parse(value));
}

async function dispatch(
  options: ForwardOptions,
  sessionId: string,
  message: SseMessage,
): Promise<string | null> {
  if (message.event === STREAM_EVENTS.ready) return null;

  const event = JSON.parse(message.data) as RequestCapturedEvent | ReplayRequestedEvent;
  if (!('requestId' in event)) return null;
  const request = await requestDetail(options, event.requestId);
  const outcome = await deliver({
    sessionId,
    request,
    target: options.target,
    ...(message.event === STREAM_EVENTS.replayRequested
      ? { replayAttemptId: (event as ReplayRequestedEvent).replayAttemptId }
      : {}),
  });
  await report(options, outcome);

  const marker = outcome.status === 'SUCCEEDED' ? 'delivered' : 'failed';
  process.stdout.write(`${new Date().toISOString()} ${request.method} ${request.path} ${marker}\n`);
  if (outcome.status === 'FAILED') {
    process.stderr.write(`  ${outcome.errorMessage} — the agent will keep running.\n`);
  }
  return message.id ?? null;
}

export async function forward(options: ForwardOptions): Promise<void> {
  const sessionId = await register(options);
  let attempt = 0;
  let inFlight: Promise<string | null> | null = null;
  const controller = new AbortController();
  const state: { checkpoint: string | null } = { checkpoint: null };

  const stop = () => {
    controller.abort();
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);

  process.stdout.write(`Forwarding inbox ${options.inboxId} to ${options.target}\n`);

  try {
    while (!controller.signal.aborted) {
      try {
        const url = new URL(`${options.apiUrl}/api/v1/agent/stream`);
        url.searchParams.set('sessionId', sessionId);
        url.searchParams.set(
          'backfill',
          state.checkpoint === null ? String(options.backfill) : '0',
        );
        const response = await fetch(url, {
          headers: {
            ...authHeaders(options.token),
            accept: 'text/event-stream',
            ...(state.checkpoint !== null ? { 'last-event-id': state.checkpoint } : {}),
          },
          signal: controller.signal,
        });
        if (!response.ok) {
          throw new HookscopeApiError(
            response.status,
            `Agent stream returned ${String(response.status)}.`,
          );
        }
        if (response.body === null) throw new Error('Agent stream returned no response body.');
        attempt = 0;

        for await (const message of parseSse(response.body)) {
          // The signal handler mutates this outside TypeScript's synchronous control-flow graph.
          // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
          if (controller.signal.aborted) break;
          try {
            inFlight = dispatch(options, sessionId, message);
            const deliveredSeq = await inFlight;
            if (deliveredSeq !== null) state.checkpoint = deliveredSeq;
          } catch (error) {
            if (error instanceof HookscopeApiError && error.status === 404 && message.id) {
              // Retention or quota eviction can remove a capture before an agent fetches it. Advancing
              // past that durable gap prevents one vanished request from blocking every later event.
              state.checkpoint = message.id;
              process.stderr.write(`Skipped unavailable request at sequence ${message.id}.\n`);
              continue;
            }
            throw error;
          } finally {
            inFlight = null;
          }
        }
      } catch (error) {
        // The signal handler mutates this outside TypeScript's synchronous control-flow graph.
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
        if (controller.signal.aborted) break;
        if (error instanceof HookscopeApiError && (error.status === 401 || error.status === 403)) {
          throw new Error(
            'Agent authorisation is no longer valid. Check the inbox token and start a new forwarder.',
            { cause: error },
          );
        }
        attempt += 1;
        const delayMs = computeBackoffMs(attempt);
        process.stderr.write(
          `Stream disconnected: ${error instanceof Error ? error.message : String(error)}. Reconnecting in ${String(delayMs)}ms.\n`,
        );
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  } finally {
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
    if (inFlight !== null) await inFlight;
  }

  process.stdout.write('Forwarder stopped after draining in-flight delivery.\n');
}
