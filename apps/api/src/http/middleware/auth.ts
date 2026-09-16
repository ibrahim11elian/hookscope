import { AppError } from '@hookscope/shared';
import type { NextFunction, Request, RequestHandler, Response } from 'express';

import type { PrismaClient } from '../../db/prisma.js';
import { tokenMatchesHash } from '../../security/tokens.js';
import type { InboxService } from '../../services/inboxService.js';

const BEARER_SCHEME = /^Bearer +(?<token>[A-Za-z0-9._~+/-]+=*)$/i;

/**
 * Extracts the capability token from an `Authorization` header.
 *
 * The scheme name is matched case-insensitively because clients disagree about capitalisation, and the
 * token shape is constrained so a malformed header is rejected here rather than being hashed and
 * compared pointlessly.
 */
export function extractBearerToken(header: string | string[] | undefined): string | null {
  const value = Array.isArray(header) ? header[0] : header;
  if (value === undefined) return null;

  const match = BEARER_SCHEME.exec(value.trim());
  return match?.groups?.token ?? null;
}

export interface InboxAuthOptions {
  /** Route parameter holding the inbox id. */
  readonly param?: string;
}

/**
 * Authorises a route addressed by replay-attempt id, attaching the attempt and its inbox.
 *
 * Same status policy as `requireCapturedRequest`: no token is 401, a token that does not open this
 * attempt is 404.
 */
export function requireReplayAttempt(
  prisma: PrismaClient,
  options: InboxAuthOptions = {},
): RequestHandler {
  const param = options.param ?? 'id';

  return async function requireReplayAttemptMiddleware(
    req: Request,
    _res: Response,
    next: NextFunction,
  ): Promise<void> {
    const raw: unknown = req.params[param];
    const attemptId = typeof raw === 'string' ? raw : '';

    const token = extractBearerToken(req.headers.authorization);
    if (token === null) {
      next(AppError.unauthorized());
      return;
    }

    const attempt =
      attemptId.length === 0
        ? null
        : await prisma.replayAttempt.findUnique({
            where: { id: attemptId },
            include: { request: { select: { inbox: true } } },
          });

    if (
      attempt === null ||
      attempt.request.inbox.expiresAt.getTime() <= Date.now() ||
      !tokenMatchesHash(token, attempt.request.inbox.tokenHash)
    ) {
      req.log.warn({ replayAttemptId: attemptId, ip: req.ip }, 'replay attempt access denied');
      next(AppError.notFound('No such replay attempt.'));
      return;
    }

    req.inbox = attempt.request.inbox;
    req.replayAttempt = attempt;
    next();
  };
}

/**
 * Authorises a route addressed by captured-request id rather than inbox id, and attaches both the
 * request and its inbox.
 *
 * The status codes are chosen carefully. No token at all is 401, because the caller has presented no
 * credential. A token that does not open this request — whether because the id does not exist or
 * because it belongs to a different inbox — is 404, so a valid token cannot be used to probe for
 * request ids outside its own inbox.
 */
export function requireCapturedRequest(
  prisma: PrismaClient,
  options: InboxAuthOptions = {},
): RequestHandler {
  const param = options.param ?? 'id';

  return async function requireCapturedRequestMiddleware(
    req: Request,
    _res: Response,
    next: NextFunction,
  ): Promise<void> {
    const raw: unknown = req.params[param];
    const requestId = typeof raw === 'string' ? raw : '';

    const token = extractBearerToken(req.headers.authorization);
    if (token === null) {
      next(AppError.unauthorized());
      return;
    }

    if (requestId.length === 0) {
      next(AppError.notFound('No such captured request.'));
      return;
    }

    const captured = await prisma.capturedRequest.findUnique({
      where: { id: requestId },
      include: { inbox: true },
    });

    if (
      captured === null ||
      captured.inbox.expiresAt.getTime() <= Date.now() ||
      !tokenMatchesHash(token, captured.inbox.tokenHash)
    ) {
      req.log.warn({ capturedRequestId: requestId, ip: req.ip }, 'captured request access denied');
      next(AppError.notFound('No such captured request.'));
      return;
    }

    req.inbox = captured.inbox;
    req.capturedRequest = captured;
    next();
  };
}

/**
 * Requires a valid capability token for the inbox named in the route, and attaches the inbox to the
 * request for the handler.
 *
 * Failures are always 401 with no body detail: distinguishing "no such inbox" from "wrong token" would
 * let anyone enumerate valid inbox ids.
 */
export function requireInbox(
  service: InboxService,
  options: InboxAuthOptions = {},
): RequestHandler {
  const param = options.param ?? 'id';

  return async function requireInboxMiddleware(
    req: Request,
    _res: Response,
    next: NextFunction,
  ): Promise<void> {
    // Express types a route parameter as possibly repeated; an inbox id never is, so a non-string
    // value is simply not a valid id.
    const raw: unknown = req.params[param];
    const id = typeof raw === 'string' ? raw : '';

    if (id.length === 0) {
      next(AppError.unauthorized());
      return;
    }

    const token = extractBearerToken(req.headers.authorization);

    // The token itself is never logged, only the outcome and who asked.
    const inbox = await service.authenticate(id, token).catch((error: unknown) => {
      req.log.warn({ inboxId: id, ip: req.ip }, 'inbox authorisation failed');
      throw error;
    });

    req.inbox = inbox;
    next();
  };
}
