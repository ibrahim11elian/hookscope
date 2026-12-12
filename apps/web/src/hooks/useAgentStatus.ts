import { useQuery } from '@tanstack/react-query';

import { api } from '../api/client';
import { queryKeys, type InboxSession } from '../lib/session';

/**
 * The agent connected to this inbox, re-read on an interval: the server only knows an agent by its
 * heartbeat, so this is the freshest truth available. Faster while someone is waiting for one.
 */
export function useAgentStatus(session: InboxSession, waiting = false) {
  return useQuery({
    queryKey: queryKeys.agent(session),
    queryFn: () => api.agent(session.inboxId, session.token),
    refetchInterval: waiting ? 3_000 : 10_000,
    refetchIntervalInBackground: false,
    staleTime: 2_000,
  });
}
