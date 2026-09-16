# Runbook

## Start and stop

```bash
docker compose up --build -d
docker compose ps
curl -fsS http://localhost:8080/healthz
curl -fsS http://localhost:8080/readyz
docker compose down
```

`healthz` means the process is alive. `readyz` also checks PostgreSQL and the LISTEN bridge. If
readiness fails, inspect `docker compose logs api postgres` before restarting anything.

## Migrations

The API container runs `prisma migrate deploy` before starting. For a native development process:

```bash
pnpm db:up
pnpm migrate
pnpm dev
```

Back up PostgreSQL before applying a new production migration. This repository has no automatic
rollback; restore the database and deploy the previous image if a data migration is faulty.

## Metrics and pruning

```bash
curl -H 'authorization: Bearer OPS_TOKEN' http://localhost:8080/metrics
curl -X POST -H 'authorization: Bearer OPS_TOKEN' http://localhost:8080/api/v1/ops/prune
```

Watch `hookscope_http_request_duration_seconds`, `hookscope_captured_requests_total`,
`hookscope_active_stream_subscribers`, replay outcomes, and bridge connectivity. Rising capture p99
with healthy PostgreSQL usually points to saturated database I/O or the per-inbox eviction query.

## Incident checks

- Captures missing from the dashboard: verify `hookscope_event_bridge_connected`, then reconnect the
  browser so the durable backlog repairs any missed notifications.
- Replay blocked: confirm the target resolves only to public addresses and uses an allowed port.
- 429 responses: use the returned `Retry-After`; do not raise limits until request volume is known.
- Disk growth: trigger prune, check the configured TTL, and inspect expired inbox counts in SQL.
