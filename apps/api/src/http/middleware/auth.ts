import { AppError } from '@hookscope/shared';
import type { NextFunction, Request, RequestHandler, Response } from 'express';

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
