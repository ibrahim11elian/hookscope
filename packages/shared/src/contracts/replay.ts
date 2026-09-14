import { z } from 'zod';

import { LIMITS } from '../constants.js';
import { idSchema, isoDateTimeSchema } from './common.js';

export const replayModeSchema = z.enum(['DIRECT', 'AGENT']);
export const replayStatusSchema = z.enum(['PENDING', 'SUCCEEDED', 'FAILED']);

/**
 * Why a replay failed, kept coarse enough to be actionable in the UI and stable enough to alert on.
 * `BLOCKED` means the SSRF guard refused the target; `AGENT_ERROR` means the local agent reported a
 * failure rather than the service itself.
 */
export const replayFailureKindSchema = z.enum([
  'TIMEOUT',
  'CONNECTION',
  'BLOCKED',
  'HTTP_ERROR',
  'AGENT_ERROR',
]);

/**
 * `DIRECT` dials the target from the server and therefore must pass the SSRF guard. `AGENT` hands
 * the work to a connected CLI agent, which is the only supported path to a private address.
 */
export const createReplayRequestSchema = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('DIRECT'),
    targetUrl: z.url().max(LIMITS.replayTargetMaxLength),
  }),
  z.object({
    mode: z.literal('AGENT'),
  }),
]);

export const replayAttemptSchema = z.object({
  id: idSchema,
  requestId: idSchema,
  mode: replayModeSchema,
  target: z.string().max(LIMITS.replayTargetMaxLength),
  status: replayStatusSchema,
  responseCode: z.number().int().min(100).max(599).nullable(),
  responseBody: z.string().max(LIMITS.replayResponseBodyMaxChars).nullable(),
  failureKind: replayFailureKindSchema.nullable(),
  errorMessage: z.string().nullable(),
  durationMs: z.number().int().nonnegative().nullable(),
  createdAt: isoDateTimeSchema,
  completedAt: isoDateTimeSchema.nullable(),
});

export type ReplayMode = z.infer<typeof replayModeSchema>;
export type ReplayStatus = z.infer<typeof replayStatusSchema>;
export type ReplayFailureKind = z.infer<typeof replayFailureKindSchema>;
export type CreateReplayRequest = z.infer<typeof createReplayRequestSchema>;
export type ReplayAttemptDto = z.infer<typeof replayAttemptSchema>;
