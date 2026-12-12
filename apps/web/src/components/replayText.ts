import type { ReplayAttemptDto, ReplayFailureKind } from '@hookscope/shared';

import { shortTarget } from '../lib/agentCommand';

export const FAILURE_LABELS: Record<ReplayFailureKind, string> = {
  TIMEOUT: 'Timed out',
  CONNECTION: 'Could not connect',
  BLOCKED: 'Refused by the address policy',
  HTTP_ERROR: 'Target answered with an error',
  AGENT_ERROR: 'The agent reported an error',
};

const REASONS: Record<number, string> = {
  200: 'OK',
  201: 'Created',
  202: 'Accepted',
  204: 'No Content',
  301: 'Moved Permanently',
  302: 'Found',
  304: 'Not Modified',
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  405: 'Method Not Allowed',
  409: 'Conflict',
  413: 'Content Too Large',
  415: 'Unsupported Media Type',
  422: 'Unprocessable Content',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
  504: 'Gateway Timeout',
};

export function statusLine(code: number): string {
  const reason = REASONS[code];
  return reason === undefined ? String(code) : `${String(code)} ${reason}`;
}

export type AttemptTone = 'pending' | 'ok' | 'bad';

export function attemptTone(attempt: ReplayAttemptDto): AttemptTone {
  if (attempt.status === 'PENDING') return 'pending';
  return attempt.status === 'SUCCEEDED' ? 'ok' : 'bad';
}

/** "200 OK in 18 ms", "Timed out", "Waiting for the agent": only what the server recorded. */
export function attemptTitle(attempt: ReplayAttemptDto): string {
  if (attempt.status === 'PENDING') {
    return attempt.mode === 'AGENT' ? 'Waiting for the agent' : 'Sending';
  }
  const took = attempt.durationMs === null ? '' : ` in ${String(attempt.durationMs)} ms`;
  if (attempt.responseCode !== null) return `${statusLine(attempt.responseCode)}${took}`;
  return attempt.failureKind === null ? 'Failed' : FAILURE_LABELS[attempt.failureKind];
}

/** "via agent → localhost:3000" or "to api.example.com". */
export function attemptRoute(attempt: ReplayAttemptDto): string {
  const host = shortTarget(attempt.target);
  return attempt.mode === 'AGENT' ? `via agent → ${host}` : `to ${host}`;
}
