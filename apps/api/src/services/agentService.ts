import {
  AppError,
  LIMITS,
  type AgentSessionDto,
  type CreateAgentSessionRequest,
  type ReplayAttemptDto,
  type ReportDeliveryRequest,
  type ReportDeliveryResponse,
  type ReplayRequestedEvent,
} from '@hookscope/shared';
import type { AgentSession, CapturedRequest, Inbox } from '@prisma/client';

import type { Config } from '../config/env.js';
import type { PrismaClient } from '../db/prisma.js';
import type { Metrics } from '../observability/metrics.js';
import { publishEvent } from '../events/channel.js';
import { replayRequestedEvent } from '../events/types.js';
import { generateId } from '../security/tokens.js';
import { tokenMatchesHash } from '../security/tokens.js';
import { toReplayDto } from './requestQueryService.js';

export interface AuthenticatedAgentSession {
  readonly session: AgentSession;
  readonly inbox: Inbox;
}

export interface AgentService {
  create(input: CreateAgentSessionRequest): Promise<AgentSessionDto>;
  authenticate(sessionId: string, token: string | null): Promise<AuthenticatedAgentSession>;
  heartbeat(sessionId: string): Promise<void>;
  /** The most recently seen live session for an inbox, or null when no agent is connected. */
  active(inboxId: string): Promise<AgentSessionDto | null>;
  queueReplay(capturedRequest: CapturedRequest): Promise<ReplayAttemptDto>;
  pendingReplayEvents(inboxId: string, sessionId: string): Promise<readonly ReplayRequestedEvent[]>;
  report(input: ReportDeliveryRequest, inboxId: string): Promise<ReportDeliveryResponse>;
}

export interface AgentServiceDependencies {
  readonly prisma: PrismaClient;
  readonly config: Pick<Config, 'SSE_HEARTBEAT_MS'>;
  readonly metrics?: Metrics;
}

function toAgentDto(session: AgentSession): AgentSessionDto {
  return {
    sessionId: session.id,
    inboxId: session.inboxId,
    target: session.target,
    label: session.label,
    connectedAt: session.connectedAt.toISOString(),
    lastSeenAt: session.lastSeenAt.toISOString(),
  };
}

export function createAgentService(deps: AgentServiceDependencies): AgentService {
  const { prisma, config } = deps;
  const staleBefore = (): Date =>
    new Date(Date.now() - Math.max(config.SSE_HEARTBEAT_MS * 3, 45_000));
  const liveSession = (inboxId: string) =>
    prisma.agentSession.findFirst({
      where: { inboxId, disconnectedAt: null, lastSeenAt: { gte: staleBefore() } },
      orderBy: { lastSeenAt: 'desc' },
    });

  return {
    async create(input) {
      const session = await prisma.$transaction(async (tx) => {
        await tx.agentSession.updateMany({
          where: { inboxId: input.inboxId, disconnectedAt: null },
          data: { disconnectedAt: new Date() },
        });
        return tx.agentSession.create({
          data: {
            id: generateId(),
            inboxId: input.inboxId,
            target: input.target,
            methods: input.methods ?? [],
            ...(input.label !== undefined ? { label: input.label } : {}),
          },
        });
      });
      return toAgentDto(session);
    },

    async authenticate(sessionId, token) {
      if (token === null) throw AppError.unauthorized();

      const session = await prisma.agentSession.findUnique({
        where: { id: sessionId },
        include: { inbox: true },
      });
      const matches = tokenMatchesHash(token, session?.inbox.tokenHash ?? ABSENT_HASH);

      if (
        session === null ||
        !matches ||
        session.inbox.expiresAt.getTime() <= Date.now() ||
        session.disconnectedAt !== null
      ) {
        throw AppError.unauthorized();
      }
      return { session, inbox: session.inbox };
    },

    async heartbeat(sessionId) {
      const updated = await prisma.agentSession.updateMany({
        where: { id: sessionId, disconnectedAt: null },
        data: { lastSeenAt: new Date() },
      });
      if (updated.count === 0) throw AppError.agentNotConnected();
    },

    async active(inboxId) {
      const session = await liveSession(inboxId);
      return session === null ? null : toAgentDto(session);
    },

    async queueReplay(capturedRequest) {
      const session = await liveSession(capturedRequest.inboxId);
      if (session === null) throw AppError.agentNotConnected();

      return prisma.$transaction(async (tx) => {
        const attempt = await tx.replayAttempt.create({
          data: {
            id: generateId(),
            requestId: capturedRequest.id,
            mode: 'AGENT',
            target: session.target.slice(0, LIMITS.replayTargetMaxLength),
            status: 'PENDING',
          },
        });
        await publishEvent(
          tx,
          replayRequestedEvent({
            inboxId: capturedRequest.inboxId,
            sessionId: session.id,
            requestId: capturedRequest.id,
            replayAttemptId: attempt.id,
            target: session.target,
          }),
        );
        return toReplayDto(attempt);
      });
    },

    async pendingReplayEvents(inboxId, sessionId) {
      const attempts = await prisma.replayAttempt.findMany({
        where: { mode: 'AGENT', status: 'PENDING', request: { inboxId } },
        orderBy: { createdAt: 'asc' },
      });
      return attempts.map((attempt) => ({
        inboxId,
        sessionId,
        requestId: attempt.requestId,
        replayAttemptId: attempt.id,
        target: attempt.target,
      }));
    },

    async report(input, inboxId) {
      const session = await prisma.agentSession.findUnique({ where: { id: input.sessionId } });
      if (session?.inboxId !== inboxId) throw AppError.notFound('No such agent session.');

      const captured = await prisma.capturedRequest.findUnique({
        where: { id: input.requestId },
        select: { inboxId: true, seq: true },
      });
      if (captured?.inboxId !== inboxId) throw AppError.notFound('No such captured request.');

      const attempt = await prisma.$transaction(async (tx) => {
        if (input.replayAttemptId !== undefined) {
          const pending = await tx.replayAttempt.findUnique({
            where: { id: input.replayAttemptId },
            include: { request: { select: { inboxId: true } } },
          });
          if (
            pending?.request.inboxId !== inboxId ||
            pending.requestId !== input.requestId ||
            pending.mode !== 'AGENT' ||
            pending.status !== 'PENDING'
          ) {
            throw AppError.notFound('No matching pending agent replay.');
          }
          return tx.replayAttempt.update({
            where: { id: pending.id },
            data: deliveryOutcome(input),
          });
        }

        return tx.replayAttempt.create({
          data: {
            id: generateId(),
            requestId: input.requestId,
            mode: 'AGENT',
            target: session.target,
            ...deliveryOutcome(input),
          },
        });
      });

      deps.metrics?.replayOutcomes.inc({
        mode: attempt.mode,
        status: attempt.status,
        failure_kind: attempt.failureKind ?? 'none',
      });

      return { replayAttemptId: attempt.id, seq: captured.seq.toString() };
    },
  };
}

function deliveryOutcome(input: ReportDeliveryRequest) {
  return {
    status: input.status,
    ...(input.responseCode !== undefined ? { responseCode: input.responseCode } : {}),
    ...(input.responseBody !== undefined
      ? { responseBody: input.responseBody.slice(0, LIMITS.replayResponseBodyMaxChars) }
      : {}),
    ...(input.status === 'FAILED'
      ? {
          failureKind: input.failureKind,
          errorMessage: input.errorMessage.slice(0, 1024),
        }
      : {}),
    durationMs: input.durationMs,
    completedAt: new Date(),
  };
}

const ABSENT_HASH = '0'.repeat(64);
