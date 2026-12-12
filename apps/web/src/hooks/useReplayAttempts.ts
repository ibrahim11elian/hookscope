import type { ReplayAttemptDto } from '@hookscope/shared';
import { useQueries, useQueryClient, type Query, type QueryState } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';

import { api } from '../api/client';
import { queryKeys, type InboxSession } from '../lib/session';

/** Roughly five and a half minutes of automatic checks, slowing down as the attempt ages. */
const POLL_SCHEDULE: readonly (readonly [fetches: number, intervalMs: number])[] = [
  [10, 1_500],
  [30, 4_000],
  [60, 8_000],
];

function pollInterval(attempt: ReplayAttemptDto | undefined, fetches: number): number | false {
  if (attempt?.status !== 'PENDING') return false;
  for (const [limit, interval] of POLL_SCHEDULE) if (fetches < limit) return interval;
  return false;
}

/** Automatic checks made so far, successful or not. */
function checkCount(state: QueryState<ReplayAttemptDto> | undefined): number {
  return state === undefined ? 0 : state.dataUpdateCount + state.errorUpdateCount;
}

export interface TrackedAttempt {
  readonly attempt: ReplayAttemptDto;
  /** True while the attempt is PENDING and automatic checking has stopped. */
  readonly checkPaused: boolean;
  readonly checking: boolean;
  readonly checkError: Error | null;
  readonly checkAgain: () => void;
}

/**
 * Every attempt for a request, newest first. PENDING attempts — whether just queued here or
 * already pending when the request was opened — are re-read from `GET /replays/:id` until the
 * server reports SUCCEEDED or FAILED. Nothing is ever marked finished without that answer.
 */
export function useReplayAttempts(
  session: InboxSession,
  requestId: string,
  stored: readonly ReplayAttemptDto[],
  justQueued: ReplayAttemptDto | null,
): TrackedAttempt[] {
  const client = useQueryClient();
  const attempts = useMemo(() => {
    const all =
      justQueued !== null && !stored.some((attempt) => attempt.id === justQueued.id)
        ? [justQueued, ...stored]
        : [...stored];
    return all.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }, [stored, justQueued]);
  const pending = attempts.filter((attempt) => attempt.status === 'PENDING');

  const checks = useQueries({
    queries: pending.map((attempt) => ({
      queryKey: queryKeys.replay(session, attempt.id),
      queryFn: () => api.replayAttempt(attempt.id, session.token),
      initialData: attempt,
      staleTime: 0,
      refetchOnMount: false,
      retry: false,
      refetchInterval: (query: Query<ReplayAttemptDto>) =>
        pollInterval(query.state.data, checkCount(query.state)),
    })),
  });

  const settledIds = checks
    .map((check) => (check.data.status === 'PENDING' ? null : check.data.id))
    .filter((id) => id !== null)
    .join(',');

  // Once the server reports an outcome, reload the request so its stored history agrees.
  useEffect(() => {
    if (settledIds === '') return;
    void client.invalidateQueries({ queryKey: queryKeys.detail(session, requestId) });
  }, [client, session, requestId, settledIds]);

  return attempts.map((attempt) => {
    const index = pending.indexOf(attempt);
    const check = index === -1 ? undefined : checks[index];
    if (check === undefined) {
      return {
        attempt,
        checkPaused: false,
        checking: false,
        checkError: null,
        checkAgain: () => undefined,
      };
    }
    const latest = check.data;
    const state = client.getQueryState<ReplayAttemptDto>(queryKeys.replay(session, latest.id));
    return {
      attempt: latest,
      checkPaused:
        latest.status === 'PENDING' &&
        !check.isFetching &&
        pollInterval(latest, checkCount(state)) === false,
      checking: check.isFetching,
      checkError: check.error,
      checkAgain: () => {
        void check.refetch();
      },
    };
  });
}
