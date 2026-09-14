import { z } from 'zod';

import { LIMITS } from '../constants.js';
import { idSchema, ingestKeySchema, isoDateTimeSchema } from './common.js';

export const createInboxRequestSchema = z.object({
  name: z.string().trim().min(1).max(LIMITS.inboxNameMaxLength).optional(),
});

export const inboxSchema = z.object({
  id: idSchema,
  name: z.string().nullable(),
  ingestKey: ingestKeySchema,
  /** Absolute URL a provider should be pointed at. */
  captureUrl: z.url(),
  createdAt: isoDateTimeSchema,
  /** Timestamp of the most recent capture, or null if nothing has arrived yet. */
  lastSeenAt: isoDateTimeSchema.nullable(),
  expiresAt: isoDateTimeSchema,
  requestCount: z.number().int().nonnegative(),
});

/**
 * The only response that ever contains the capability token in plaintext. The server stores a
 * SHA-256 hash, so this value cannot be recovered afterwards.
 */
export const createInboxResponseSchema = z.object({
  inbox: inboxSchema,
  token: z.string().min(32),
});

export type CreateInboxRequest = z.infer<typeof createInboxRequestSchema>;
export type InboxDto = z.infer<typeof inboxSchema>;
export type CreateInboxResponse = z.infer<typeof createInboxResponseSchema>;
