/**
 * An authenticated view of one inbox. `epoch` changes whenever the token changes, and every query
 * key is scoped by it, so data or errors fetched with a previous token can never be shown under
 * a new one. The token itself is never part of a key or URL.
 */
export interface InboxSession {
  readonly inboxId: string;
  readonly token: string;
  readonly epoch: number;
}

export const queryKeys = {
  /** Everything cached for an inbox, across all token epochs. */
  inbox: (inboxId: string) => ['inbox', inboxId] as const,
  scope: (s: InboxSession) => ['inbox', s.inboxId, s.epoch] as const,
  summary: (s: InboxSession) => ['inbox', s.inboxId, s.epoch, 'summary'] as const,
  lists: (s: InboxSession) => ['inbox', s.inboxId, s.epoch, 'requests'] as const,
  list: (s: InboxSession, q: string) => ['inbox', s.inboxId, s.epoch, 'requests', q] as const,
  detail: (s: InboxSession, requestId: string) =>
    ['inbox', s.inboxId, s.epoch, 'request', requestId] as const,
  agent: (s: InboxSession) => ['inbox', s.inboxId, s.epoch, 'agent'] as const,
  replay: (s: InboxSession, attemptId: string) =>
    ['inbox', s.inboxId, s.epoch, 'replay', attemptId] as const,
};
