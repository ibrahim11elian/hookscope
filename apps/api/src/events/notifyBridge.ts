import { computeBackoffMs } from '@hookscope/shared';
import { Client } from 'pg';

import type { Logger } from '../observability/logger.js';
import { EVENT_CHANNEL, decodeEventPayload, quoteChannelName } from './channel.js';
import type { EventHub } from './hub.js';

export interface NotifyBridgeOptions {
  readonly databaseUrl: string;
  readonly hub: EventHub;
  readonly logger: Logger;
  readonly channel?: string;
  readonly maxReconnectDelayMs?: number;
  readonly random?: () => number;
}

/**
 * Bridges PostgreSQL notifications into the in-process hub, so an event published by any API instance
 * reaches subscribers connected to any other.
 *
 * It holds its own dedicated connection rather than borrowing from Prisma's pool, because `LISTEN` is
 * a property of a session: a pooled connection could be handed to another query and the subscription
 * would be lost with it.
 *
 * `NOTIFY` is fire-and-forget, so a subscriber connected across a network blip can miss an event. The
 * durable repair is the stream's `Last-Event-ID` backlog, which re-reads from the table; this bridge is
 * the low-latency path, not the source of truth.
 */
export class NotifyBridge {
  private readonly options: NotifyBridgeOptions;
  private readonly channel: string;
  private client: Client | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private attempt = 0;
  private stopped = false;

  constructor(options: NotifyBridgeOptions) {
    this.options = options;
    this.channel = options.channel ?? EVENT_CHANNEL;
    // Fails fast at construction rather than at the first LISTEN.
    quoteChannelName(this.channel);
  }

  get connected(): boolean {
    return this.client !== null;
  }

  /** Statistic for the readiness endpoint and for tests: how many reconnects have been attempted. */
  get reconnectAttempts(): number {
    return this.attempt;
  }

  async start(): Promise<void> {
    this.stopped = false;
    await this.connect();
  }

  async stop(): Promise<void> {
    this.stopped = true;

    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    await this.disposeClient();
  }

  private async connect(): Promise<void> {
    const client = new Client({
      connectionString: this.options.databaseUrl,
      // Makes this connection identifiable in pg_stat_activity, which matters when debugging why a
      // listener stopped receiving.
      application_name: 'hookscope-listener',
    });

    // Registered before connecting so a failure during the handshake is handled by the same path as a
    // later drop, rather than becoming an unhandled error event.
    client.on('error', (error: Error) => {
      this.handleConnectionLoss(error);
    });

    client.on('notification', (message) => {
      this.handleNotification(message.channel, message.payload);
    });

    await client.connect();
    await client.query(`LISTEN ${quoteChannelName(this.channel)}`);

    this.client = client;
    this.attempt = 0;
    this.options.logger.info({ channel: this.channel }, 'event bridge listening');
  }

  private handleNotification(channel: string, payload: string | undefined): void {
    if (channel !== this.channel) return;

    const event = decodeEventPayload(payload);
    if (event === null) {
      this.options.logger.warn({ channel }, 'discarded malformed event notification');
      return;
    }

    this.options.hub.publishLocal(event);
  }

  private handleConnectionLoss(error: Error): void {
    if (this.stopped) return;

    this.options.logger.warn({ err: error }, 'event bridge connection lost');
    void this.disposeClient();
    this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    // One pending attempt at a time: `error` can fire more than once for a single dropped connection.
    if (this.stopped || this.reconnectTimer !== null) return;

    this.attempt += 1;
    const delayMs = computeBackoffMs(this.attempt, {
      baseMs: 250,
      ...(this.options.maxReconnectDelayMs !== undefined
        ? { maxMs: this.options.maxReconnectDelayMs }
        : {}),
      ...(this.options.random !== undefined ? { random: this.options.random } : {}),
    });

    this.options.logger.info({ attempt: this.attempt, delayMs }, 'event bridge reconnecting');

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect().catch((error: unknown) => {
        this.handleConnectionLoss(error instanceof Error ? error : new Error(String(error)));
      });
    }, delayMs);

    // Does not hold the process open; the HTTP server is what keeps it alive.
    this.reconnectTimer.unref();
  }

  private async disposeClient(): Promise<void> {
    const client = this.client;
    this.client = null;
    if (client === null) return;

    // Listeners are removed first so `end()` cannot re-enter the loss handler.
    client.removeAllListeners();

    try {
      await client.end();
    } catch (error) {
      this.options.logger.debug({ err: error }, 'error while closing the event bridge connection');
    }
  }
}
