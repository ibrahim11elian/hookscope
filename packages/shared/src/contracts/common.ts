import { z } from 'zod';

import { LIMITS } from '../constants.js';
import { ERROR_CODES } from '../errors.js';

/** Public identifiers are nanoid-shaped: URL-safe, fixed alphabet, no separators. */
export const idSchema = z
  .string()
  .min(1)
  .max(24)
  .regex(/^[A-Za-z0-9_-]+$/, 'Identifiers must be URL-safe.');

export const ingestKeySchema = z
  .string()
  .min(16)
  .max(32)
  .regex(/^[A-Za-z0-9_-]+$/, 'Ingest keys must be URL-safe.');

/** `seq` is a PostgreSQL bigint; it crosses the wire as a decimal string to survive JSON. */
export const seqSchema = z.string().regex(/^\d{1,19}$/, 'Sequence must be a decimal integer.');

export const cursorSchema = z.string().min(1).max(LIMITS.cursorMaxLength);

export const isoDateTimeSchema = z.iso.datetime();

const headerValueSchema = z.union([z.string(), z.array(z.string()).nonempty()]);

export const headerMapSchema = z.record(z.string(), headerValueSchema);

export const queryMapSchema = z.record(z.string(), headerValueSchema);

export const errorDetailSchema = z.object({
  path: z.string().optional(),
  message: z.string(),
});

export const errorEnvelopeSchema = z.object({
  error: z.object({
    code: z.enum(ERROR_CODES),
    message: z.string(),
    details: z.array(errorDetailSchema).optional(),
    requestId: z.string().optional(),
  }),
});

/**
 * Query-string pagination. `limit` arrives as a string, hence the coercion; the maximum is enforced
 * server-side so a client cannot ask for an unbounded page.
 */
export const paginationQuerySchema = z.object({
  cursor: cursorSchema.optional(),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(LIMITS.requestPageSizeMax)
    .default(LIMITS.requestPageSizeDefault),
});

export type Id = z.infer<typeof idSchema>;
export type HeaderMap = z.infer<typeof headerMapSchema>;
export type QueryMap = z.infer<typeof queryMapSchema>;
export type PaginationQuery = z.infer<typeof paginationQuerySchema>;
export type ErrorDetailDto = z.infer<typeof errorDetailSchema>;
export type ErrorEnvelopeDto = z.infer<typeof errorEnvelopeSchema>;
