import {
  STREAM_EVENTS,
  requestCapturedEventSchema,
  type InboxDto,
  type ListRequestsResponse,
} from '@hookscope/shared';
import { useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { api } from '../api/client';

export type StreamStatus = 'connecting' | 'live' | 'reconnecting' | 'error';

export function useInboxStream(inboxId: string, token: string): StreamStatus {
  const client = useQueryClient();
  const [status, setStatus] = useState<StreamStatus>('connecting');

  useEffect(() => {
    const controller = new AbortController();
    let reconnect: ReturnType<typeof setTimeout> | null = null;
    let lastEventId: string | null = null;
    let attempts = 0;

    const connect = async (): Promise<void> => {
      try {
        setStatus(attempts === 0 ? 'connecting' : 'reconnecting');
        const response = await fetch(`${api.root}/api/v1/inboxes/${inboxId}/stream`, {
          headers: {
            authorization: `Bearer ${token}`,
            accept: 'text/event-stream',
            ...(lastEventId !== null ? { 'last-event-id': lastEventId } : {}),
          },
          signal: controller.signal,
        });
        if (!response.ok || response.body === null) throw new Error('Stream unavailable.');
        attempts = 0;
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        while (!controller.signal.aborted) {
          const { value, done } = await reader.read();
          if (done) throw new Error('Stream closed.');
          buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
          let boundary = buffer.indexOf('\n\n');
          while (boundary !== -1) {
            const frame = buffer.slice(0, boundary);
            buffer = buffer.slice(boundary + 2);
            const event = parseFrame(frame);
            if (event?.name === STREAM_EVENTS.ready) setStatus('live');
            if (event?.name === STREAM_EVENTS.requestCaptured) {
              const summary = requestCapturedEventSchema.parse(JSON.parse(event.data));
              lastEventId = event.id ?? summary.seq;
              const listItem = {
                id: summary.requestId,
                inboxId: summary.inboxId,
                seq: summary.seq,
                method: summary.method,
                path: summary.path,
                bodySize: summary.bodySize,
                contentType: summary.contentType,
                sourceIp: summary.sourceIp,
                receivedAt: summary.receivedAt,
                durationMs: summary.durationMs,
                replayCount: summary.replayCount,
              };
              client.setQueryData<InfiniteData<ListRequestsResponse>>(
                ['requests', inboxId, ''],
                (cached) => {
                  if (
                    cached === undefined ||
                    cached.pages.some((page) =>
                      page.items.some((request) => request.id === summary.requestId),
                    )
                  ) {
                    return cached;
                  }
                  const first = cached.pages[0];
                  if (first === undefined) return cached;
                  return {
                    ...cached,
                    pages: [
                      { ...first, items: [listItem, ...first.items] },
                      ...cached.pages.slice(1),
                    ],
                  };
                },
              );
              client.setQueryData<InboxDto>(['inbox', inboxId], (cached) =>
                cached === undefined
                  ? cached
                  : {
                      ...cached,
                      requestCount: cached.requestCount + 1,
                      lastSeenAt: summary.receivedAt,
                    },
              );
              void client.invalidateQueries({
                predicate: ({ queryKey }) =>
                  queryKey[0] === 'requests' && queryKey[1] === inboxId && queryKey[2] !== '',
              });
            }
            boundary = buffer.indexOf('\n\n');
          }
        }
      } catch {
        if (controller.signal.aborted) return;
        attempts += 1;
        setStatus(attempts > 5 ? 'error' : 'reconnecting');
        reconnect = setTimeout(() => void connect(), Math.min(15_000, 750 * 2 ** attempts));
      }
    };

    void connect();
    return () => {
      controller.abort();
      if (reconnect !== null) clearTimeout(reconnect);
    };
  }, [client, inboxId, token]);

  return status;
}

function parseFrame(frame: string): { name: string; data: string; id?: string } | null {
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
