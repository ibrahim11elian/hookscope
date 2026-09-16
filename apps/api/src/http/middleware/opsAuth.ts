import { AppError } from '@hookscope/shared';
import type { NextFunction, Request, RequestHandler, Response } from 'express';

import type { Config } from '../../config/env.js';
import { hashToken, tokenMatchesHash } from '../../security/tokens.js';
import { extractBearerToken } from './auth.js';

export function requireOpsToken(config: Pick<Config, 'OPS_TOKEN'>): RequestHandler {
  const expectedHash = config.OPS_TOKEN === undefined ? null : hashToken(config.OPS_TOKEN);

  return function requireOpsTokenMiddleware(
    req: Request,
    _res: Response,
    next: NextFunction,
  ): void {
    if (expectedHash === null) {
      next(AppError.serviceUnavailable('Operator endpoints are not configured.'));
      return;
    }

    const token = extractBearerToken(req.headers.authorization);
    if (token === null || !tokenMatchesHash(token, expectedHash)) {
      req.log.warn({ ip: req.ip }, 'operator authorisation failed');
      next(AppError.unauthorized('Missing or invalid operator token.'));
      return;
    }
    next();
  };
}
