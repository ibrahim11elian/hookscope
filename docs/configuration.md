# Configuration

| Variable                       | Default                 | Purpose                                                              |
| ------------------------------ | ----------------------- | -------------------------------------------------------------------- |
| `NODE_ENV`                     | `development`           | Runtime mode; production enables stricter validation.                |
| `PORT`                         | `4000`                  | API listening port.                                                  |
| `LOG_LEVEL`                    | `info`                  | Pino level.                                                          |
| `DATABASE_URL`                 | required                | PostgreSQL connection string.                                        |
| `POSTGRES_PORT`                | `55432`                 | Host port mapped to PostgreSQL by Docker Compose.                    |
| `WEB_PORT`                     | `8080`                  | Host port mapped to the dashboard by Docker Compose.                 |
| `COMPOSE_PUBLIC_BASE_URL`      | `http://localhost:8080` | Compose override for public capture URLs.                            |
| `COMPOSE_CORS_ALLOWED_ORIGINS` | `http://localhost:8080` | Compose override for browser origins.                                |
| `TRUST_PROXY`                  | `false`                 | Express proxy trust: boolean, hop count, or proxy list.              |
| `PUBLIC_BASE_URL`              | `http://localhost:4000` | Origin used in capture URLs.                                         |
| `CORS_ALLOWED_ORIGINS`         | `http://localhost:5173` | Comma-separated dashboard origins.                                   |
| `MAX_BODY_BYTES`               | `1048576`               | Maximum captured body size.                                          |
| `INBOX_TTL_HOURS`              | `24`                    | Inbox retention period.                                              |
| `INBOX_MAX_REQUESTS`           | `500`                   | Stored rows per inbox before oldest-first eviction.                  |
| `CAPTURE_RATE_PER_MIN`         | `600`                   | Capture rate per inbox.                                              |
| `INBOX_CREATE_RATE_PER_HOUR`   | `60`                    | Inbox creation rate per source IP.                                   |
| `REPLAY_RATE_PER_MIN`          | `60`                    | Replay rate per inbox.                                               |
| `VERIFY_RATE_PER_MIN`          | `120`                   | Signature verification rate per inbox.                               |
| `REPLAY_TIMEOUT_MS`            | `10000`                 | Direct replay timeout.                                               |
| `REPLAY_ALLOWED_PORTS`         | `80,443`                | Direct replay destination ports.                                     |
| `ALLOW_PRIVATE_REPLAY_TARGETS` | `false`                 | Development-only private-address escape hatch.                       |
| `SSE_HEARTBEAT_MS`             | `15000`                 | Stream heartbeat and agent liveness cadence.                         |
| `SSE_BACKLOG_LIMIT`            | `100`                   | Maximum events replayed on resume.                                   |
| `SSE_MAX_STREAMS_PER_INBOX`    | `20`                    | Per-inbox concurrent stream cap.                                     |
| `SSE_MAX_STREAMS_TOTAL`        | `2000`                  | Per-process stream cap.                                              |
| `PRUNE_INTERVAL_MS`            | `300000`                | Retention scheduler interval.                                        |
| `OPS_TOKEN`                    | none                    | Bearer token for metrics and manual pruning; required in production. |

The web app accepts `VITE_API_URL` at build time. Leave it empty when nginx serves the SPA and
proxies `/api` on the same origin. The CLI accepts `--api` or `HOOKSCOPE_API_URL`.
