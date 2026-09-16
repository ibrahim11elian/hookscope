# Security model

## Capabilities

The ingest key is an unguessable, write-only capability. It deliberately accepts anonymous traffic
because third-party webhook providers cannot present a Hookscope token. It cannot read, replay, or
delete data. Compensating controls are a 1 MiB default body cap, per-inbox capture rate limit,
oldest-first row eviction, a retention TTL, and an unguessable key with 160 bits of entropy.

The inbox token is a 256-bit read/admin capability. Hookscope stores only its SHA-256 hash, compares
hashes in constant time, redacts authorization and secret-bearing headers from logs, and returns the
plaintext token only in the inbox-creation response with `Cache-Control: no-store`.

## Direct replay and SSRF

Only `http` and `https` targets on `REPLAY_ALLOWED_PORTS` are accepted. All resolved addresses are
checked against loopback, private, link-local, CGNAT, multicast, and reserved ranges. The HTTP client
connects to the validated address while preserving the original hostname for Host and TLS, closing
the DNS-rebinding window. Redirects are not followed. `ALLOW_PRIVATE_REPLAY_TARGETS` is rejected in
production and should only be used during isolated local development.

Captured request headers are visible to anyone holding the inbox token and are forwarded on replay
except for hop-by-hop, Host, length, encoding, and illegal header values. That can include provider
credentials such as `authorization` or `cookie`; operators should treat inbox tokens as secrets and
review the displayed target before replaying to a third party.

## Proxy trust

`TRUST_PROXY=false` is the safe default. Set a hop count or CIDR list only when traffic reaches the
API through a proxy you control. Trusting arbitrary `X-Forwarded-For` values would let callers evade
the per-IP inbox-creation limit and forge stored source addresses.

## Agent

The agent is outbound-only. The API never dials its local target. Session ids are not credentials:
every stream and delivery report is checked against the inbox capability token, and a delivery can
only complete a pending attempt for the same request and inbox.

## Operational surfaces

`/metrics` and `/api/v1/ops/prune` require `OPS_TOKEN`. Do not reuse an inbox token. Prometheus labels
use route patterns rather than request ids to avoid leaking capabilities or creating unbounded label
cardinality.
