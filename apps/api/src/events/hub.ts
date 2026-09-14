import type { Logger } from '../observability/logger.js';
import type { EventListener, InboxEvent } from './types.js';

/**
 * In-process fan-out, one subscriber set per inbox.
 *
 * A plain `Map` of `Set`s rather than Node's `EventEmitter`: an emitter warns once past ten listeners
 * on a channel, has no notion of per-inbox teardown, and makes "how many subscribers does this inbox
 * have?" awkward — which is exactly the metric that matters for a live stream.
 */
export class EventHub {
  private readonly listeners = new Map<string, Set<EventListener>>();
  private readonly logger: Logger | undefined;
  private closed = false;

  constructor(options?: { readonly logger?: Logger }) {
    this.logger = options?.logger;
  }

  /** Total subscribers across all inboxes. Exposed as a gauge. */
  get subscriberCount(): number {
    let total = 0;
    for (const set of this.listeners.values()) total += set.size;
    return total;
  }

  get inboxCount(): number {
    return this.listeners.size;
  }

  countFor(inboxId: string): number {
    return this.listeners.get(inboxId)?.size ?? 0;
  }

  /**
   * Registers a listener and returns its unsubscribe function.
   *
   * The empty set is deleted on unsubscribe rather than left behind: an inbox is short-lived and a
   * long-running process would otherwise accumulate one empty `Set` per inbox that ever connected.
   */
  subscribe(inboxId: string, listener: EventListener): () => void {
    if (this.closed) {
      throw new Error('EventHub is closed and cannot accept new subscribers.');
    }

    const existing = this.listeners.get(inboxId);
    if (existing === undefined) {
      this.listeners.set(inboxId, new Set([listener]));
    } else {
      existing.add(listener);
    }

    let unsubscribed = false;

    return () => {
      // Idempotent: a stream can be torn down by both the client disconnecting and server shutdown.
      if (unsubscribed) return;
      unsubscribed = true;

      const set = this.listeners.get(inboxId);
      if (set === undefined) return;

      set.delete(listener);
      if (set.size === 0) this.listeners.delete(inboxId);
    };
  }

  /**
   * Delivers an event to this process's subscribers.
   *
   * A listener that throws is logged and skipped rather than aborting the loop: one client with a
   * broken socket must not stop every other subscriber from receiving the event. Iteration is over a
   * copy, so a listener that unsubscribes itself cannot mutate the set mid-loop.
   */
  publishLocal(event: InboxEvent): number {
    const set = this.listeners.get(event.inboxId);
    if (set === undefined || set.size === 0) return 0;

    let delivered = 0;

    for (const listener of [...set]) {
      try {
        listener(event);
        delivered += 1;
      } catch (error) {
        this.logger?.warn(
          { err: error, inboxId: event.inboxId, event: event.name },
          'event listener threw',
        );
      }
    }

    return delivered;
  }

  /** Drops every subscriber. Called during shutdown, after streams have been asked to close. */
  close(): void {
    this.closed = true;
    this.listeners.clear();
  }
}
