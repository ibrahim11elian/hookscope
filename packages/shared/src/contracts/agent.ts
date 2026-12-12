import { z } from 'zod';

import { CAPTURE_METHODS, LIMITS } from '../constants.js';
import { idSchema, isoDateTimeSchema, seqSchema } from './common.js';
import { replayFailureKindSchema } from './replay.js';

/**
 * The agent announces where it will deliver and which methods it cares about. The service never
 * dials this target itself — it exists only so the dashboard can show what the agent is doing and
 * so delivery reports can be attributed to a target.
 */
export const createAgentSessionRequestSchema = z.object({
  inboxId: idSchema,
  target: z.url().max(LIMITS.replayTargetMaxLength),
  methods: z.array(z.enum(CAPTURE_METHODS)).nonempty().optional(),
  /** Free-form label shown in the dashboard, e.g. a hostname. */
  label: z.string().trim().min(1).max(80).optional(),
});

export const agentSessionSchema = z.object({
  sessionId: idSchema,
  inboxId: idSchema,
  target: z.string(),
  label: z.string().nullable(),
  connectedAt: isoDateTimeSchema,
  lastSeenAt: isoDateTimeSchema,
});

/** The agent currently connected to an inbox, if any: what the dashboard shows beside Replay. */
export const agentStatusResponseSchema = z.object({
  agent: agentSessionSchema.nullable(),
});

export const agentStreamQuerySchema = z.object({
  sessionId: idSchema,
  /** Deliver up to N already-captured requests before tailing (Requirement 7.7). */
  backfill: z.coerce.number().int().min(0).max(LIMITS.agentBackfillMax).default(0),
});

export const reportDeliveryRequestSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('SUCCEEDED'),
    sessionId: idSchema,
    requestId: idSchema,
    /** Present when the delivery fulfils an operator-triggered agent replay. */
    replayAttemptId: idSchema.optional(),
    responseCode: z.number().int().min(100).max(599),
    responseBody: z.string().max(LIMITS.replayResponseBodyMaxChars).optional(),
    durationMs: z.number().int().nonnegative(),
  }),
  z.object({
    status: z.literal('FAILED'),
    sessionId: idSchema,
    requestId: idSchema,
    replayAttemptId: idSchema.optional(),
    responseCode: z.number().int().min(100).max(599).optional(),
    responseBody: z.string().max(LIMITS.replayResponseBodyMaxChars).optional(),
    failureKind: replayFailureKindSchema,
    errorMessage: z.string().max(1024),
    durationMs: z.number().int().nonnegative(),
  }),
]);

export const reportDeliveryResponseSchema = z.object({
  replayAttemptId: idSchema,
  /** Echoed so the agent can advance its checkpoint only for acknowledged work. */
  seq: seqSchema,
});

export type CreateAgentSessionRequest = z.infer<typeof createAgentSessionRequestSchema>;
export type AgentSessionDto = z.infer<typeof agentSessionSchema>;
export type AgentStatusResponse = z.infer<typeof agentStatusResponseSchema>;
export type AgentStreamQuery = z.infer<typeof agentStreamQuerySchema>;
export type ReportDeliveryRequest = z.infer<typeof reportDeliveryRequestSchema>;
export type ReportDeliveryResponse = z.infer<typeof reportDeliveryResponseSchema>;
