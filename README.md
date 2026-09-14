# Hookscope

**A webhook debugger you can self-host: capture any inbound webhook, watch it arrive live, and
replay it — including to your `localhost` — without a tunnel.**

> Status: in development. This README was written **before** the code as the scope contract for the
> build. Every section below describes the v1 target; anything not needed for the demo is listed
> under [Out of scope](#out-of-scope) rather than being built.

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
- Streams new requests into a dashboard within a second of arrival (Server-Sent Events).
- **Replays** any captured request to a URL of your choice, or to your own machine through an
  outbound-only CLI agent — no tunnel, no inbound port, no public hostname.
- Verifies **HMAC signatures** (Stripe, GitHub, or a generic scheme) over the exact stored bytes and
  tells you _why_ verification failed, not just that it did.

## The demo that proves it

1. Create an inbox in the dashboard, copy the capture URL.
2. Point a real Stripe/GitHub test webhook at it — the event appears in the list in under a second.
3. Paste the signing secret; the signature pane shows `valid` with the computed digest.
4. Run `hookscope forward --to http://localhost:3000/webhooks` on your machine.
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
pnpm install
docker compose up -d postgres
cp .env.example .env
pnpm --filter @hookscope/api migrate:dev
pnpm dev
```

Full instructions land with the Docker stack; see `docs/` as it fills in.

## Out of scope

Deliberately not in v1, and why: user accounts and teams (capability tokens are enough for a
disposable inbox), automatic forwarding of _every_ event (replay-on-demand proves the hard part),
payload transformation rules, provider-specific event decoding beyond signature schemes, multi-region
capture.

## License

MIT — see [LICENSE](./LICENSE).
