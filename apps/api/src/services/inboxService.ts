import {
  AppError,
  type CreateInboxRequest,
  type CreateInboxResponse,
  type InboxDto,
} from '@hookscope/shared';
import type { Inbox } from '@prisma/client';

import { captureUrlFor, type Config } from '../config/env.js';
import type { PrismaClient } from '../db/prisma.js';
import {
  generateCapabilityToken,
  generateId,
  generateIngestKey,
  hashToken,
  tokenMatchesHash,
} from '../security/tokens.js';

export interface InboxServiceDependencies {
  readonly prisma: PrismaClient;
  readonly config: Pick<Config, 'PUBLIC_BASE_URL' | 'INBOX_TTL_HOURS'>;
}

export interface InboxService {
  create(input: CreateInboxRequest): Promise<CreateInboxResponse>;
  findById(id: string): Promise<Inbox | null>;
  /** Resolves a capture URL's key, treating an expired inbox as absent. */
  findLiveByIngestKey(ingestKey: string): Promise<Inbox | null>;
  /**
   * Loads an inbox and checks the presented token.
   *
   * A missing inbox and a wrong token produce the same 401. Answering 404 for one and 401 for the
   * other would turn the endpoint into an oracle for which inbox ids exist, and inbox ids appear in
   * dashboard URLs.
   */
  authenticate(id: string, token: string | null): Promise<Inbox>;
  delete(id: string): Promise<void>;
  toDto(inbox: Inbox): InboxDto;
}

export function createInboxService(deps: InboxServiceDependencies): InboxService {
  const { prisma, config } = deps;

  function toDto(inbox: Inbox): InboxDto {
    return {
      id: inbox.id,
      name: inbox.name,
      ingestKey: inbox.ingestKey,
      captureUrl: captureUrlFor(config, inbox.ingestKey),
      createdAt: inbox.createdAt.toISOString(),
      lastSeenAt: inbox.lastSeenAt?.toISOString() ?? null,
      expiresAt: inbox.expiresAt.toISOString(),
      requestCount: inbox.requestCount,
    };
  }

  return {
    toDto,

    async create(input) {
      const token = generateCapabilityToken();
      const expiresAt = new Date(Date.now() + config.INBOX_TTL_HOURS * 60 * 60 * 1000);

      const inbox = await prisma.inbox.create({
        data: {
          id: generateId(),
          ...(input.name !== undefined ? { name: input.name } : {}),
          ingestKey: generateIngestKey(),
          // Only the hash is persisted; the plaintext below is the one and only time it exists.
          tokenHash: hashToken(token),
          expiresAt,
        },
      });

      return { inbox: toDto(inbox), token };
    },

    async findById(id) {
      return prisma.inbox.findUnique({ where: { id } });
    },

    async findLiveByIngestKey(ingestKey) {
      const inbox = await prisma.inbox.findUnique({ where: { ingestKey } });
      if (inbox === null) return null;

      // An inbox past its expiry is gone as far as callers are concerned, even though pruning has not
      // reached it yet. Accepting captures into it would resurrect data that is due for deletion.
      return inbox.expiresAt.getTime() > Date.now() ? inbox : null;
    },

    async authenticate(id, token) {
      if (token === null) throw AppError.unauthorized();

      const inbox = await prisma.inbox.findUnique({ where: { id } });

      // The token is still hashed and compared even when the inbox is missing, so the response time
      // does not reveal which of the two failed.
      const referenceHash = inbox?.tokenHash ?? NON_MATCHING_HASH;
      const matches = tokenMatchesHash(token, referenceHash);

      if (inbox === null || !matches || inbox.expiresAt.getTime() <= Date.now()) {
        throw AppError.unauthorized();
      }

      return inbox;
    },

    async delete(id) {
      // Captured requests, replay attempts, and agent sessions go with it, by cascade.
      await prisma.inbox.delete({ where: { id } });
    },
  };
}

/**
 * A well-formed but unreachable hash, used so the constant-time comparison still runs when the inbox
 * does not exist. It is the SHA-256 of a value no generated token can equal.
 */
const NON_MATCHING_HASH = hashToken('\u0000hookscope:absent-inbox');
