# Architecture

Hookscope has three deployables and one shared contract package.

```text
webhook provider ──► nginx ──► API ── transaction ──► PostgreSQL
                                 │                        │
                                 │              LISTEN / NOTIFY
                                 ▼                        ▼
                         browser SSE              API event hub
                                 │                        │
                                 └──── CLI agent SSE ◄───┘
                                           │
                                           ▼
                                      localhost
```

`packages/shared` owns browser-safe DTO schemas, error codes, header policy, cursor encoding, and
backoff. Node-only signature and network code uses the `@hookscope/shared/signatures` and
`@hookscope/shared/net` entry points so the web bundle never pulls in Node built-ins.

## Capture lifecycle

1. A provider sends any supported HTTP method to `/i/{ingestKey}`.
2. Express reads the body as bytes. The API writes the request, updates inbox activity, enforces the
   per-inbox row cap, and calls `pg_notify` in one transaction.
3. Every API instance listens on `hookscope_events`. Its in-process event hub sends the summary to
   local dashboard and agent SSE subscribers.
4. Clients fetch the full body only when needed. The stream never carries payload bytes.

## Ordering and recovery

`captured_request.seq` is the ordering primitive for pagination, SSE ids, resume, and agent
checkpoints. A reconnecting client sends `Last-Event-ID`; the API reads newer rows from PostgreSQL
before resuming the live tail. PostgreSQL is therefore the durable source of truth and `NOTIFY` is
only the low-latency path.

## Process boundaries

- API instances are stateless except for bounded rate-limit buckets and local SSE connections.
- Agent sessions and replay attempts are persisted, so any instance can determine connectivity.
- Scheduled pruning uses a PostgreSQL advisory transaction lock, making concurrent schedulers safe.
- Graceful shutdown stops the prune timer and LISTEN client, closes SSE streams, drains HTTP work,
  then disconnects Prisma.
