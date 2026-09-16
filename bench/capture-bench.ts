import autocannon from 'autocannon';

const apiUrl = (process.env.HOOKSCOPE_API_URL ?? 'http://localhost:4000').replace(/\/+$/, '');
const duration = Number(process.env.BENCH_DURATION_SECONDS ?? '15');
const connections = Number(process.env.BENCH_CONNECTIONS ?? '50');
const payloadBytes = Number(process.env.BENCH_PAYLOAD_BYTES ?? '1024');

const created = await fetch(`${apiUrl}/api/v1/inboxes`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ name: 'capture benchmark' }),
});
if (!created.ok) throw new Error(`Inbox creation failed with ${String(created.status)}.`);
const body = (await created.json()) as { inbox: { ingestKey: string } };

const result = await autocannon({
  // Use the same origin being benchmarked. The inbox's public capture URL may intentionally point
  // at a deployment hostname that is not reachable from the load-generator host.
  url: `${apiUrl}/i/${body.inbox.ingestKey}`,
  method: 'POST',
  connections,
  duration,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ payload: 'x'.repeat(Math.max(0, payloadBytes - 20)) }),
});

process.stdout.write(
  `${JSON.stringify(
    {
      measuredAt: new Date().toISOString(),
      durationSeconds: duration,
      connections,
      payloadBytes,
      requestsPerSecond: result.requests.average,
      latencyMs: {
        p50: result.latency.p50,
        p95UpperBound: result.latency.p97_5,
        p97_5: result.latency.p97_5,
        p99: result.latency.p99,
      },
      errors: result.errors,
      timeouts: result.timeouts,
    },
    null,
    2,
  )}\n`,
);
