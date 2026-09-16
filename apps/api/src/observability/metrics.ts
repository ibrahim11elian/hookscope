import { Counter, Gauge, Histogram, Registry } from 'prom-client';

import type { NotifyBridge } from '../events/notifyBridge.js';
import type { EventHub } from '../events/hub.js';
import type { SseRegistry } from '../http/sse.js';

export interface MetricsSources {
  readonly hub: EventHub;
  readonly streams: SseRegistry;
  readonly bridge: Pick<NotifyBridge, 'connected' | 'reconnectAttempts'>;
}

export class Metrics {
  readonly registry = new Registry();
  readonly capturedRequests = new Counter({
    name: 'hookscope_captured_requests_total',
    help: 'Captured webhook requests.',
    registers: [this.registry],
  });
  readonly replayOutcomes = new Counter({
    name: 'hookscope_replay_outcomes_total',
    help: 'Replay outcomes by mode, status, and failure kind.',
    labelNames: ['mode', 'status', 'failure_kind'] as const,
    registers: [this.registry],
  });
  readonly prunedInboxes = new Counter({
    name: 'hookscope_pruned_inboxes_total',
    help: 'Expired inboxes removed by retention pruning.',
    registers: [this.registry],
  });
  private readonly httpRequests = new Counter({
    name: 'hookscope_http_requests_total',
    help: 'HTTP requests by method, route, and status.',
    labelNames: ['method', 'route', 'status'] as const,
    registers: [this.registry],
  });
  private readonly httpDuration = new Histogram({
    name: 'hookscope_http_request_duration_seconds',
    help: 'HTTP request duration by method and route.',
    labelNames: ['method', 'route'] as const,
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
    registers: [this.registry],
  });

  constructor(sources: MetricsSources) {
    new Gauge({
      name: 'hookscope_active_stream_subscribers',
      help: 'Open SSE streams in this API process.',
      registers: [this.registry],
      collect() {
        this.set(sources.streams.size);
      },
    });
    new Gauge({
      name: 'hookscope_event_bridge_connected',
      help: 'Whether the PostgreSQL LISTEN bridge is connected.',
      registers: [this.registry],
      collect() {
        this.set(sources.bridge.connected ? 1 : 0);
      },
    });
    new Gauge({
      name: 'hookscope_event_bridge_reconnect_attempts',
      help: 'Current consecutive PostgreSQL LISTEN reconnect attempts.',
      registers: [this.registry],
      collect() {
        this.set(sources.bridge.reconnectAttempts);
      },
    });
    new Gauge({
      name: 'hookscope_event_hub_subscribers',
      help: 'Event hub listeners in this API process.',
      registers: [this.registry],
      collect() {
        this.set(sources.hub.subscriberCount);
      },
    });
  }

  recordHttp(method: string, route: string, status: number, durationMs: number): void {
    const labels = { method, route };
    this.httpRequests.inc({ ...labels, status: String(status) });
    this.httpDuration.observe(labels, durationMs / 1_000);
  }
}
