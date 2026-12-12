# Hookscope

**A webhook debugger you can self-host: capture any inbound webhook, watch it arrive live, and
replay it — including to your `localhost` — without a tunnel.**

> Status: v1 implementation complete. Live URL: _set this after deployment_. The CI workflow is at
> [`.github/workflows/ci.yml`](./.github/workflows/ci.yml); add its repository badge after configuring
> a Git remote.

---

## The problem

Debugging a webhook integration is unusually painful:

1. **The request is invisible.** Your handler returns 400 and you have no idea what the provider
   actually sent.
2. **Reproducing it is expensive.** Retesting a Stripe `payment_intent.succeeded` means creating
   another payment.
3. **Your laptop is unreachable.** The provider cannot POST to `localhost:3000` behind NAT.

## What Hookscope does

- Gives you a capture URL in one click, no signup.
- Stores every inbound request **byte for byte** — method, path, query, headers, raw body, source IP,
  timing.
- Streams new requests into the dashboard as they arrive (Server-Sent Events).
- **Replays** any captured request to a URL of your choice, or to your own machine through an
  outbound-only CLI agent — no tunnel, no inbound port, no public hostname.
- Verifies **HMAC signatures** (Stripe, GitHub, or a generic scheme) over the exact stored bytes and
  tells you _why_ verification failed, not just that it did.

## The demo that proves it

1. Create an inbox in the dashboard, copy the capture URL.
2. Point a real Stripe/GitHub test webhook at it — the event appears live in the list.
3. Paste the signing secret; the signature pane shows `valid` with the computed digest.
4. Run `hookscope forward --to http://localhost:3000` on your machine.
5. Hit **Replay** — the captured event lands on your local handler, breakpoints and all.

## Architecture at a glance

```
provider ──POST /i/{ingestKey}──► API ──insert + NOTIFY──► PostgreSQL
                                   │                          │ LISTEN
                                   ├── SSE ──► dashboard       │
                                   └── SSE ──► CLI agent ──► localhost:3000
```

- **Storage:** PostgreSQL only. Live fan-out across API instances uses `LISTEN/NOTIFY`, so there is
  no Redis to operate.
- **Auth:** capability tokens per inbox (256-bit, SHA-256 hashed at rest, delivered to the browser in
  the URL fragment). The capture endpoint is deliberately unauthenticated — providers cannot present
  a token — and is protected by an unguessable key, body caps, rate limits, and a retention TTL.
- **Replay safety:** the replay target is validated against private/loopback/link-local ranges and
  the connection is pinned to the resolved address, so the endpoint is not an SSRF primitive.

## Repository layout

| Path              | What it is                                                               |
| ----------------- | ------------------------------------------------------------------------ |
| `packages/shared` | Zod contracts, error codes, and the signature-verification library       |
| `apps/api`        | Express API: capture, query, SSE, replay, agent protocol, metrics        |
| `apps/web`        | React dashboard                                                          |
| `apps/cli`        | `hookscope` agent that delivers captured requests to `localhost`         |
| `docs/`           | Architecture, engineering decisions, security model, runbook, benchmarks |

## Quick start

```bash
docker compose up --build
```

Open `http://localhost:8080`. The stack starts PostgreSQL, applies migrations, starts the API, and
serves the dashboard through nginx. Change the development operator token before exposing the stack.

For native development:

```bash
pnpm install
docker compose up -d postgres
cp .env.example .env
pnpm migrate
pnpm dev
```

## Forward to localhost

```bash
pnpm --filter '@hookscope/cli...' build
alias hookscope="node $PWD/apps/cli/dist/index.js"

read -rs HOOKSCOPE_TOKEN && export HOOKSCOPE_TOKEN   # paste the inbox token, then Enter
hookscope forward \
  --api http://localhost:8080 \
  --inbox INBOX_ID \
  --to http://localhost:3000 \
  --backfill 5
```

The token is read from `HOOKSCOPE_TOKEN`, so it never lands in your shell history; `--token` still
works and takes precedence. Each request is delivered to the `--to` address with its captured path
appended, so a capture at `/i/KEY/stripe/events` arrives at `http://localhost:3000/stripe/events`.
The dashboard shows the connected agent (its hostname and target) next to Replay.

The agent reconnects with jittered backoff, resumes from its last acknowledged sequence, reports each
delivery outcome, and drains in-flight work on SIGINT/SIGTERM.

## Contracts and operations

- OpenAPI 3.1: `GET /api/v1/openapi.json`
- Liveness / readiness: `GET /healthz`, `GET /readyz`
- Prometheus metrics: `GET /metrics` with the operator bearer token
- Manual retention prune: `POST /api/v1/ops/prune` with the operator bearer token
- Configuration: [docs/configuration.md](./docs/configuration.md)
- Runbook: [docs/runbook.md](./docs/runbook.md)
- Security model: [docs/security.md](./docs/security.md)
- Demo: [docs/demo.md](./docs/demo.md)

## Deliverables

- [x] Byte-exact capture with quotas and retention
- [x] Cursor pagination, search, and live SSE with resume
- [x] Direct replay with DNS pinning and an outbound localhost agent
- [x] Stripe, GitHub, and generic HMAC diagnostics
- [x] Keyboard-operable React dashboard with explicit loading, empty, and failure states
- [x] OpenAPI, metrics, structured logs, health probes, Docker Compose, and CI
- [x] Architecture, tradeoff, security, configuration, API, demo, and runbook documentation
- [x] Measured capture benchmark with methodology and host details

> Demo GIF slot: replace this note with the deployment-specific recording.

## Out of scope

Deliberately not in v1, and why: user accounts and teams (capability tokens are enough for a
disposable inbox), server-side forwarding rules without a connected agent, payload transformation
rules, provider-specific event decoding beyond signature schemes, and multi-region capture.

Known operational limits: process-local rate limits scale with the number of API replicas, and
PostgreSQL `NOTIFY` is repaired by SSE resume rather than guaranteed as a durable queue. The checked-in
benchmark is a local Docker Desktop measurement, not a production capacity guarantee.

## License

MIT — see [LICENSE](./LICENSE).
