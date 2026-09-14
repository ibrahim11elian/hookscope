import type { Prisma } from '@prisma/client';

import { inboxEventSchema, type InboxEvent } from './types.js';

/** The single PostgreSQL notification channel every API instance listens on. */
export const EVENT_CHANNEL = 'hookscope_events';

/**
 * PostgreSQL rejects a notification payload of 8000 bytes or more. The margin leaves room for the
 * JSON envelope; the only unbounded field is the captured path, which is truncated for the event
 * because the full value is one REST call away.
 */
const MAX_PAYLOAD_BYTES = 7000;
const MAX_EVENT_PATH_LENGTH = 512;

const SAFE_CHANNEL_NAME = /^[a-z_][a-z0-9_]*$/;

/**
 * Quotes a channel name for `LISTEN`, which cannot take a bind parameter.
 *
 * The name is validated against a conservative pattern first, so even though it is a compile-time
 * constant today, a future configurable channel cannot become a SQL injection.
 */
export function quoteChannelName(channel: string): string {
  if (!SAFE_CHANNEL_NAME.test(channel)) {
    throw new Error(`Unsafe notification channel name: ${JSON.stringify(channel)}`);
  }
  return `"${channel}"`;
}

export function encodeEventPayload(event: InboxEvent): string {
  const bounded: InboxEvent =
    event.name === 'request.captured'
      ? {
          ...event,
          data: { ...event.data, path: event.data.path.slice(0, MAX_EVENT_PATH_LENGTH) },
        }
      : event;

  const payload = JSON.stringify(bounded);

  if (Buffer.byteLength(payload, 'utf8') > MAX_PAYLOAD_BYTES) {
    throw new Error(
      `Event payload for inbox ${event.inboxId} exceeds the notification limit; it must stay a summary.`,
    );
  }

  return payload;
}

/**
 * Parses a payload received from the database. Returns null on anything unexpected: a malformed
 * notification is not worth crashing a listener that is serving every inbox on this instance.
 */
export function decodeEventPayload(raw: string | undefined): InboxEvent | null {
  if (raw === undefined || raw.length === 0) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  const result = inboxEventSchema.safeParse(parsed);
  return result.success ? result.data : null;
}

/** Anything that can run a raw statement: the Prisma client itself, or a transaction client. */
export type RawQueryExecutor = Pick<Prisma.TransactionClient, '$executeRaw'>;

/**
 * Publishes an event through PostgreSQL.
 *
 * Called with a transaction client, `pg_notify` inherits the transaction: the notification is
 * delivered only if that transaction commits, and never if it rolls back. That is precisely the
 * semantics wanted for capture — no subscriber is ever told about a request that was not stored — and
 * it comes for free rather than needing an outbox table or a post-commit hook.
 *
 * `pg_notify(...)` is used rather than the `NOTIFY` statement because only the function form accepts
 * bind parameters.
 *
 * Run through `$executeRaw` rather than `$queryRaw`: `pg_notify` returns `void`, and Prisma cannot
 * deserialise a void column — it fails with "Failed to deserialize column of type 'void'". No rows are
 * wanted here anyway.
 */
export async function publishEvent(executor: RawQueryExecutor, event: InboxEvent): Promise<void> {
  const payload = encodeEventPayload(event);
  await executor.$executeRaw`SELECT pg_notify(${EVENT_CHANNEL}, ${payload})`;
}
