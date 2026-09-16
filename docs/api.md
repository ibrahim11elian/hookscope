# API walkthrough

The live OpenAPI 3.1 document is served at `GET /api/v1/openapi.json` and is generated from the same
Zod schemas used to validate runtime requests and responses.

Create an inbox. The body is optional; the token is returned only here.

```bash
curl -sS -X POST http://localhost:8080/api/v1/inboxes \
  -H 'content-type: application/json' \
  -d '{"name":"payments"}'
```

Send a capture to the returned `inbox.captureUrl`:

```bash
curl -sS -X POST http://localhost:8080/i/INGEST_KEY/stripe \
  -H 'content-type: application/json' \
  -d '{"type":"payment_intent.succeeded"}'
```

Use the capability token for reads:

```bash
curl -sS http://localhost:8080/api/v1/inboxes/INBOX_ID/requests \
  -H 'authorization: Bearer CAPABILITY_TOKEN'
```

Errors use one envelope:

```json
{
  "error": {
    "code": "UNAUTHORIZED",
    "message": "Missing or invalid inbox token.",
    "requestId": "…"
  }
}
```

Rate-limited responses include `Retry-After`, `RateLimit-Remaining`, and `RateLimit-Reset`. The SSE
routes accept `Last-Event-ID`; the inbox stream also accepts `?lastEventId=` for command-line clients.
