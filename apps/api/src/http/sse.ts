import type { Response } from 'express';

import type { Logger } from '../observability/logger.js';

/**
 * Server-Sent Events plumbing.
 *
 * SSE rather than WebSockets because the live feed is strictly server to client: SSE gives automatic
 * browser reconnection and `Last-Event-ID` resume semantics that map directly onto the per-inbox
 * sequence numbers, and it travels through ordinary HTTP proxies. A WebSocket upgrade would add
 * framing and a second protocol for no benefit here.
 */

export interface SseStreamOptions {
  readonly res: Response;
  readonly heartbeatMs: number;
  /** Told to the client as the reconnection delay hint. */
  readonly retryMs?: number;
  /**
   * If the kernel and Node buffers grow past this, the client is not reading fast enough and the
   * connection is dropped. Without it, one stalled reader would grow the process's memory without
   * bound, which is a denial of service against every other subscriber.
   */
  readonly maxBufferedBytes?: number;
  readonly logger: Logger;
}

const DEFAULT_MAX_BUFFERED_BYTES = 1_048_576;

export class SseStream {
  private readonly options: SseStreamOptions;
  private heartbeat: NodeJS.Timeout | null = null;
  private closeHandlers: (() => void)[] = [];
  private ended = false;

  constructor(options: SseStreamOptions) {
    this.options = options;
  }

  get closed(): boolean {
    return this.ended || this.options.res.writableEnded;
  }

  /**
   * Writes the SSE preamble.
   *
   * `no-transform` stops a proxy from gzipping the stream, which would make it buffer; the nginx-
   * specific `x-accel-buffering: no` says the same thing to the most common reverse proxy. Nagle's
   * algorithm is disabled because these are tiny, latency-sensitive writes and coalescing them would
   * add up to 40ms for no bandwidth gain.
   */
  start(): void {
    const { res } = this.options;

    res.status(200);
    res.setHeader('content-type', 'text/event-stream; charset=utf-8');
    res.setHeader('cache-control', 'no-cache, no-transform');
    res.setHeader('connection', 'keep-alive');
    res.setHeader('x-accel-buffering', 'no');
    res.flushHeaders();

    res.socket?.setNoDelay(true);

    if (this.options.retryMs !== undefined) {
      this.write(`retry: ${String(this.options.retryMs)}\n\n`);
    }

    // Comment frames keep an idle connection alive: a proxy that sees nothing for its timeout will
    // close the socket, and the client would reconnect in a loop for no reason.
    this.heartbeat = setInterval(() => {
      this.comment('keep-alive');
    }, this.options.heartbeatMs);

    // Does not hold the process open; the socket does that while the client is connected.
    this.heartbeat.unref();

    const onClose = () => {
      this.close();
    };
    res.on('close', onClose);
    res.on('error', onClose);
  }

  comment(text: string): void {
    this.write(`: ${text}\n\n`);
  }

  /**
   * Sends one event. `id` is set only for events that are resumable, so a client's `Last-Event-ID`
   * always names a real position in the capture sequence.
   */
  send(name: string, data: unknown, id?: string): void {
    const payload = JSON.stringify(data);

    let frame = '';
    if (id !== undefined) frame += `id: ${id}\n`;
    frame += `event: ${name}\n`;

    // The spec is line-oriented, so every line of the payload needs its own `data:` prefix. JSON never
    // contains a raw newline, but doing this properly costs nothing and survives a format change.
    for (const line of payload.split('\n')) {
      frame += `data: ${line}\n`;
    }
    frame += '\n';

    this.write(frame);
  }

  onClose(handler: () => void): void {
    if (this.closed) {
      handler();
      return;
    }
    this.closeHandlers.push(handler);
  }

  close(): void {
    if (this.ended) return;
    this.ended = true;

    if (this.heartbeat !== null) {
      clearInterval(this.heartbeat);
      this.heartbeat = null;
    }

    const handlers = this.closeHandlers;
    this.closeHandlers = [];
    for (const handler of handlers) {
      try {
        handler();
      } catch (error) {
        this.options.logger.warn({ err: error }, 'sse close handler threw');
      }
    }

    if (!this.options.res.writableEnded) {
      this.options.res.end();
    }
  }

  private write(frame: string): void {
    if (this.closed) return;

    const { res } = this.options;
    res.write(frame);

    const limit = this.options.maxBufferedBytes ?? DEFAULT_MAX_BUFFERED_BYTES;
    if (res.writableLength > limit) {
      this.options.logger.warn(
        { bufferedBytes: res.writableLength, limit },
        'sse client is not keeping up, closing the stream',
      );
      this.close();
    }
  }
}

/**
 * Tracks open streams so shutdown can close them.
 *
 * Without this, a graceful stop waits for connections that by design never end, and the process is
 * eventually killed by the force-exit timer instead of exiting cleanly.
 */
export class SseRegistry {
  private readonly streams = new Set<SseStream>();

  get size(): number {
    return this.streams.size;
  }

  add(stream: SseStream): void {
    this.streams.add(stream);
    stream.onClose(() => {
      this.streams.delete(stream);
    });
  }

  closeAll(): void {
    for (const stream of [...this.streams]) {
      stream.close();
    }
    this.streams.clear();
  }
}
