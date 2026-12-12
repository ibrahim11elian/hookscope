# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Developers debugging a webhook integration: their handler rejects or mishandles a provider's request and they need to see exactly what was sent, check its signature, and send it again without re-triggering the provider. Hookscope is also the owner's portfolio project, so recruiters and engineering reviewers will judge it as a finished product; that audience is served by the product working and looking real, not by a separate pitch.

## Product Purpose

Hookscope gives a disposable capture URL, stores every inbound request byte for byte, streams it into the inbox live, verifies HMAC signatures over the stored bytes, and replays the request to a public URL or to localhost. Success is a complete capture → inspect → verify → replay loop a developer can finish in minutes.

## Positioning

Replay reaches `localhost` through an outbound-only CLI agent: no tunnel, no inbound port, no public hostname on the developer's machine. The whole stack is self-hostable (Express API, PostgreSQL, React app, CLI).

## Operating Context

The developer has a provider dashboard (Stripe, GitHub or another webhook sender) in one tab, Hookscope in another, and a terminal running their local server. Inboxes need no signup; a capability token in the inbox link grants access.

## Capabilities and Constraints

- Capture any of GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS on `/i/{key}/{any path}`; method, path, query, headers, raw body (UTF-8 or binary), source IP and timing are stored.
- Live updates over Server-Sent Events, with search and pagination.
- Signature checks: Stripe (300 s default tolerance), GitHub, generic HMAC (sha1/sha256/sha512, hex or base64). Failures name the reason: header missing or malformed, timestamp missing or out of tolerance, digest mismatch. Secrets are never stored.
- Replay directly to a public URL, or through the agent (`hookscope forward`) to localhost; each attempt keeps status, timing and a truncated response.
- Inboxes expire after 24 hours by default (`INBOX_TTL_HOURS`).
- The CLI is not published to npm; it is built from the repository.

## Brand Commitments

Name: Hookscope. The owner rejected the earlier Codex visual identity and the first violet redesign as generic; the approved app direction is wire-format / packet log (raw HTTP as the interface, color only for signal).

## Evidence on Hand

README problem statement and feature list; 421 passing tests; synthetic request fixtures. There is no live URL, public repository link, user, testimonial, customer, benchmark or production claim yet: none may be invented.

## Product Principles

- The real request is the product; show it, don't describe it.
- Never show success before the operation finishes; state and recovery are always visible.
- Credentials are exposed deliberately, with their scope stated.
- Every task works on a phone as well as a desktop.
