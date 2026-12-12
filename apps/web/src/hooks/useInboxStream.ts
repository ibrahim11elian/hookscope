import {
  STREAM_EVENTS,
  requestCapturedEventSchema,
  type CapturedRequestSummaryDto,
  type ListRequestsResponse,
} from '@hookscope/shared';
import { useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';

import { api } from '../api/client';
import { queryKeys, type InboxSession } from '../lib/session';

/**
 * `connecting`/`reconnecting` while the stream is being (re)established, `live` after the server's
 * ready event, `retrying` after repeated failures (still retrying, more slowly), and `stopped` when
 * the token was refused or the inbox is gone, which retrying cannot fix.
 */
export type StreamStatus = 'connecting' | 'live' | 'reconnecting' | 'retrying' | 'stopped';
export type AccessProblem = 'unauthorized' | 'not-found';

class StreamRefused extends Error {
  constructor(readonly problem: AccessProblem) {
    super(problem);
  }
}

export function useInboxStream(
  session: InboxSession,
  onAccessProblem: (problem: AccessProblem) => void,
): StreamStatus {
  const client = useQueryClient();
  const [status, setStatus] = useState<StreamStatus>('connecting');
  const reportProblem = useRef(onAccessProblem);
  useEffect(() => {
    reportProblem.current = onAccessProblem;
  }, [onAccessProblem]);

  useEffect(() => {
    const controller = new AbortController();
    let reconnect: ReturnType<typeof setTimeout> | null = null;
    let lastEventId: string | null = null;
    let attempts = 0;

    // The server is the authority on order, totals and retention (quota eviction), so every change
    // ends in a refetch of the summary and every request list. Bursts are coalesced: a refetch runs
    // once events go quiet for 200 ms, and at least once a second while they keep arriving.
    // Invalidation cancels an in-flight fetch and starts a new one, so a fetch that began before
    // the latest event can never be the last word.
    let resyncTimer: ReturnType<typeof setTimeout> | null = null;
    let burstStartedAt: number | null = null;

    const resync = (): void => {
      if (resyncTimer !== null) clearTimeout(resyncTimer);
      resyncTimer = null;
      burstStartedAt = null;
      void client.invalidateQueries({ queryKey: queryKeys.summary(session) });
      void client.invalidateQueries({ queryKey: queryKeys.lists(session) });
    };

    const scheduleResync = (): void => {
      const now = Date.now();
      burstStartedAt ??= now;
      if (resyncTimer !== null) clearTimeout(resyncTimer);
      const wait = Math.max(0, Math.min(200, burstStartedAt + 1_000 - now));
      resyncTimer = setTimeout(resync, wait);
    };

    // Immediate feedback until the refetch lands: place the capture in the unfiltered first page by
    // sequence, so resumed backlog events never jump above newer requests. Captures older than the
    // whole first page belong to a later page and are left to the refetch.
    const insertCaptured = (summary: CapturedRequestSummaryDto): void => {
      client.setQueryData<InfiniteData<ListRequestsResponse>>(
        queryKeys.list(session, ''),
        (cached) => {
          const first = cached?.pages[0];
          if (cached === undefined || first === undefined) return cached;
          const known = cached.pages.some((page) =>
            page.items.some((item) => item.id === summary.id),
          );
          if (known) return cached;
          const oldest = first.items.at(-1);
          if (first.hasMore && oldest !== undefined && compareSeq(summary.seq, oldest.seq) < 0) {
            return cached;
          }
          const items = [summary, ...first.items].sort((a, b) => compareSeq(b.seq, a.seq));
          return { ...cached, pages: [{ ...first, items }, ...cached.pages.slice(1)] };
        },
      );
      scheduleResync();
    };

    const handleFrame = (frame: ParsedFrame): void => {
      if (frame.name === STREAM_EVENTS.ready) {
        setStatus('live');
        resync();
        return;
      }
      if (frame.name !== STREAM_EVENTS.requestCaptured) return;
      let data: unknown;
      try {
        data = JSON.parse(frame.data);
      } catch {
        return;
      }
      const parsed = requestCapturedEventSchema.safeParse(data);
      if (!parsed.success) return;
      const { requestId, ...summary } = parsed.data;
      lastEventId = frame.id ?? summary.seq;
      insertCaptured({ id: requestId, ...summary });
    };

    const connect = async (): Promise<void> => {
      try {
        setStatus(attempts === 0 ? 'connecting' : attempts > 5 ? 'retrying' : 'reconnecting');
        const response = await fetch(
          `${api.root}/api/v1/inboxes/${encodeURIComponent(session.inboxId)}/stream`,
          {
            headers: {
              authorization: `Bearer ${session.token}`,
              accept: 'text/event-stream',
              ...(lastEventId !== null ? { 'last-event-id': lastEventId } : {}),
            },
            signal: controller.signal,
          },
        );
        if (response.status === 401) throw new StreamRefused('unauthorized');
        if (response.status === 404) throw new StreamRefused('not-found');
        if (!response.ok || response.body === null) throw new Error('Stream unavailable.');
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        while (!controller.signal.aborted) {
          const { value, done } = await reader.read();
          if (done) throw new Error('Stream closed.');
          buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
          let boundary = buffer.indexOf('\n\n');
          while (boundary !== -1) {
            const frame = parseFrame(buffer.slice(0, boundary));
            buffer = buffer.slice(boundary + 2);
            if (frame !== null) {
              if (frame.name === STREAM_EVENTS.ready) attempts = 0;
              handleFrame(frame);
            }
            boundary = buffer.indexOf('\n\n');
          }
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof StreamRefused) {
          setStatus('stopped');
          reportProblem.current(error.problem);
          return;
        }
        attempts += 1;
        setStatus(attempts > 5 ? 'retrying' : 'reconnecting');
        reconnect = setTimeout(() => void connect(), Math.min(15_000, 750 * 2 ** attempts));
      }
    };

    void connect();
    return () => {
      controller.abort();
      if (reconnect !== null) clearTimeout(reconnect);
      if (resyncTimer !== null) clearTimeout(resyncTimer);
    };
  }, [client, session]);

  return status;
}

/** `seq` is a decimal bigint string; compare without losing precision. */
function compareSeq(a: string, b: string): number {
  if (a.length !== b.length) return a.length - b.length;
  return a < b ? -1 : a > b ? 1 : 0;
}

interface ParsedFrame {
  readonly name: string;
  readonly data: string;
  readonly id?: string;
}

function parseFrame(frame: string): ParsedFrame | null {
  let name = 'message';
  let id: string | undefined;
  const data: string[] = [];
  for (const line of frame.split('\n')) {
    if (line.startsWith('event:')) name = line.slice(6).trim();
    else if (line.startsWith('id:')) id = line.slice(3).trim();
    else if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
  }
  if (data.length === 0) return null;
  return { name, data: data.join('\n'), ...(id !== undefined ? { id } : {}) };
}
