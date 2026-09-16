# Engineering decisions

## AD-1: capability tokens instead of accounts

Disposable inboxes should take seconds to create. A 256-bit bearer token grants read and admin
access; only its SHA-256 hash is stored. Accounts and recovery are intentionally outside v1.

## AD-2: unauthenticated ingest

Webhook providers cannot present Hookscope credentials. The unguessable ingest key is a write-only
capability, backed by body, rate, retention, and row-count limits.

## AD-3: store raw bytes

Signature verification must use the exact bytes the provider signed. Parsing and serializing JSON
would alter whitespace or key order.

## AD-4: SSE instead of WebSockets

Both dashboard and agent need server-to-client events. SSE provides reconnection semantics and works
through normal HTTP proxies without a bidirectional protocol.

## AD-5: PostgreSQL LISTEN/NOTIFY instead of Redis

The durable data is already in PostgreSQL. `NOTIFY` gives cross-instance fan-out without another
service. Notifications can be lost during a disconnect; the sequence-backed resume query repairs
that gap.

## AD-6: sequence numbers instead of timestamps

Timestamps can tie and make keyset pagination skip rows. `BIGSERIAL` is used for paging and resume.
The live path can momentarily observe commit reordering, but the durable query always sorts by seq.

## AD-7: pinned-address replay

Direct replay is an SSRF primitive unless constrained. Hookscope permits only configured ports,
rejects private and reserved addresses, resolves every address, pins the connection to the validated
IP, preserves the hostname for Host/TLS, and never follows redirects. A simple validate-then-fetch
flow was rejected because DNS can change between those two operations.

## AD-8: outbound agent instead of a tunnel

The agent opens an authenticated event stream, fetches captures, delivers locally, and reports the
outcome. It exposes no port and creates no public hostname. Running a TCP relay was rejected because
it adds routing, certificate, and abuse surfaces unrelated to webhook debugging.

## AD-9: PostgreSQL and process-local operational controls

Pruning coordinates with an advisory lock. Rate limits are in-process token buckets: precise for the
single-instance demo and bounded in memory, but multiplied by the number of API replicas. Strict
multi-instance quotas would require a shared limiter and are future work.
