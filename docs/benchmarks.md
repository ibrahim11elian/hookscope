# Capture benchmark

The benchmark driver is `bench/capture-bench.ts`. It creates a temporary inbox and drives concurrent
JSON captures with `autocannon`.

```bash
BENCH_DURATION_SECONDS=15 BENCH_CONNECTIONS=50 BENCH_PAYLOAD_BYTES=1024 \
  pnpm benchmark:capture
```

## Latest measurement

Measured 2026-09-16 against the final Docker Compose stack on Docker Desktop 29.5.2. The API and
PostgreSQL 17 containers ran on the same host: Intel Core i7-9850H (6 cores / 12 logical processors)
with 31.3 GiB RAM.

| Setting / result       | Value                     |
| ---------------------- | ------------------------- |
| Duration               | 15 seconds                |
| Connections            | 50                        |
| JSON payload           | 1,024 bytes               |
| Requests/second        | 1,300.54                  |
| p50 latency            | 30 ms                     |
| p95 conservative bound | 156 ms (autocannon p97.5) |
| p99 latency            | 244 ms                    |
| Errors / timeouts      | 0 / 0                     |

Autocannon does not emit an exact p95, so p97.5 is recorded as the conservative upper bound. The
first optimization target is the PostgreSQL capture transaction, particularly the count and
oldest-first eviction work once the 500-request inbox cap is reached. That bottleneck is inferred
from the write path and sustained capped-inbox workload rather than a database profiler trace; a
production capacity decision should repeat this run with database-level I/O and lock telemetry.
