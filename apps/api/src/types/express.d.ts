import type { CapturedRequest, Inbox, ReplayAttempt } from '@prisma/client';
import type { Logger } from 'pino';

/**
 * Per-request state attached by middleware. Declared here so handlers can read `req.id` and
 * `req.log` with types rather than casting.
 */
declare global {
  namespace Express {
    interface Request {
      /** Correlation id: propagated from `x-request-id` when present, otherwise generated. */
      id: string;
      /** Logger bound to this request's correlation id. */
      log: Logger;
      /** High-resolution start time, used to report handling duration. */
      startedAt: bigint;
      /**
       * Set by `requireInbox` and by `requireCapturedRequest`. Present only on routes behind
       * capability-token authorisation, so a handler reading it can rely on the token having been
       * checked.
       */
      inbox: Inbox;
      /** Set by `requireCapturedRequest` and by `requireReplayAttempt`. */
      capturedRequest: CapturedRequest;
      /** Set by `requireReplayAttempt` on routes addressed by replay-attempt id. */
      replayAttempt: ReplayAttempt;
    }
  }
}
