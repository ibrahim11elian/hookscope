import {
  LIMITS,
  type AgentSessionDto,
  type CapturedRequestDetailDto,
  type CreateReplayRequest,
  type ReplayAttemptDto,
} from '@hookscope/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useImperativeHandle, useRef, useState, type Ref } from 'react';

import { ApiError, api, isApiError } from '../api/client';
import type { TrackedAttempt } from '../hooks/useReplayAttempts';
import { parseHttpUrl, shortTarget } from '../lib/agentCommand';
import { formatAgo, formatTimeMs, useNow } from '../lib/format';
import { headerValues } from '../lib/rawRequest';
import { queryKeys, type InboxSession } from '../lib/session';
import { Icon } from './Icons';
import { Notice } from './Notice';
import { attemptRoute, attemptTitle, attemptTone } from './replayText';

export interface ReplayHandle {
  /** The primary replay: through the agent when one is connected, else opens the URL field. */
  readonly replay: () => void;
}

interface Props {
  readonly open: boolean;
  readonly onToggle: (() => void) | undefined;
  readonly session: InboxSession;
  readonly request: CapturedRequestDetailDto;
  readonly attempts: readonly TrackedAttempt[];
  readonly agent: AgentSessionDto | null | undefined;
  readonly onQueued: (attempt: ReplayAttemptDto) => void;
  readonly onConnectAgent: () => void;
  readonly handleRef: Ref<ReplayHandle>;
}

/** Hosts the server's address policy will refuse; a hint only, the server decides. */
function looksPrivate(host: string): boolean {
  const name = host.replace(/^\[|\]$/g, '').toLowerCase();
  return (
    name === 'localhost' ||
    name.endsWith('.localhost') ||
    name.endsWith('.local') ||
    name.endsWith('.internal') ||
    name === '::1' ||
    name === '0.0.0.0' ||
    name.startsWith('127.') ||
    name.startsWith('10.') ||
    name.startsWith('192.168.') ||
    name.startsWith('169.254.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(name)
  );
}

/** Where the replay lands: the target with the captured path and query appended, as the server does. */
function deliveredUrl(target: URL, request: CapturedRequestDetailDto): string {
  const url = new URL(target.href);
  if (request.path !== '' && request.path !== '/') {
    url.pathname = `${url.pathname.replace(/\/+$/, '')}/${request.path.replace(/^\/+/, '')}`;
  }
  for (const [name, value] of Object.entries(request.query)) {
    for (const item of headerValues(value)) url.searchParams.append(name, item);
  }
  return url.href;
}

export function DeliveryRail(props: Props) {
  const { open, onToggle, session, request, attempts, agent, onQueued, onConnectAgent, handleRef } =
    props;
  const client = useQueryClient();
  const now = useNow(5_000);
  const [directOpen, setDirectOpen] = useState(false);
  const [target, setTarget] = useState('');
  const [targetError, setTargetError] = useState<string | null>(null);
  const targetRef = useRef<HTMLInputElement>(null);
  const primaryRef = useRef<HTMLButtonElement>(null);
  const ids = { target: useId(), targetHelp: useId(), history: useId() };

  const replay = useMutation({
    mutationFn: (input: CreateReplayRequest) => api.replay(request.id, session.token, input),
    onSuccess: (attempt) => {
      client.setQueryData(queryKeys.replay(session, attempt.id), attempt);
      onQueued(attempt);
      void client.invalidateQueries({ queryKey: queryKeys.detail(session, request.id) });
      void client.invalidateQueries({ queryKey: queryKeys.lists(session) });
    },
    onError: (error) => {
      if (isApiError(error, 'AGENT_NOT_CONNECTED')) {
        void client.invalidateQueries({ queryKey: queryKeys.agent(session) });
      }
    },
  });

  const openDirect = (): void => {
    if (!open) onToggle?.();
    setDirectOpen(true);
    replay.reset();
    requestAnimationFrame(() => targetRef.current?.focus());
  };

  useImperativeHandle(handleRef, () => ({
    replay: () => {
      if (replay.isPending) return;
      if (agent != null) primaryRef.current?.click();
      else openDirect();
    },
  }));

  const parsed = parseHttpUrl(target);
  const parsedUrl = typeof parsed === 'string' ? null : parsed;
  const privateHint = parsedUrl !== null && looksPrivate(parsedUrl.hostname);

  const sendDirect = (): void => {
    const error =
      typeof parsed === 'string'
        ? parsed
        : parsed.href.length > LIMITS.replayTargetMaxLength
          ? 'That URL is too long.'
          : null;
    setTargetError(error);
    if (error === null) replay.mutate({ mode: 'DIRECT', targetUrl: target.trim() });
  };

  const chronological = [...attempts].reverse();
  const latest = attempts[0];

  if (!open) {
    const agentLabel =
      agent === undefined
        ? 'Checking for an agent'
        : agent === null
          ? 'No agent connected'
          : `Agent connected: ${agent.label ?? 'agent'} → ${shortTarget(agent.target)}`;
    return (
      <aside className="rail is-collapsed" aria-label="Delivery">
        <button
          type="button"
          className="btn btn-icon"
          aria-label="Show delivery"
          aria-expanded={false}
          title="Show delivery ( ] )"
          onClick={onToggle}
        >
          <Icon name="panelRight" size={15} />
        </button>
        <span
          className={`dot ${agent == null ? 'is-idle' : 'is-ok'}`}
          role="img"
          aria-label={agentLabel}
          title={agentLabel}
        />
        {agent != null && (
          <button
            ref={primaryRef}
            type="button"
            className="btn btn-icon"
            aria-label={`Replay to ${shortTarget(agent.target)}`}
            title={`Replay to ${shortTarget(agent.target)} ( R )`}
            disabled={replay.isPending}
            onClick={() => {
              replay.mutate({ mode: 'AGENT' });
            }}
          >
            {replay.isPending ? (
              <span className="spinner" aria-hidden="true" />
            ) : (
              <Icon name="replay" size={14} />
            )}
          </button>
        )}
        {latest !== undefined && (
          <span
            className={`collapsed-outcome is-${attemptTone(latest.attempt)}`}
            role="status"
            title={`Latest replay: ${attemptTitle(latest.attempt)}`}
          >
            {latest.attempt.responseCode ?? (latest.attempt.status === 'PENDING' ? '…' : '—')}
          </span>
        )}
        {replay.error !== null && (
          <span className="collapsed-outcome is-bad" role="alert" title="The replay was refused">
            !
          </span>
        )}
      </aside>
    );
  }

  return (
    <aside className="rail" aria-label="Delivery">
      <div className="rail-head">
        <h2>Delivery</h2>
        {onToggle !== undefined && (
          <button
            type="button"
            className="btn btn-icon btn-sm"
            aria-label="Hide delivery"
            aria-expanded={true}
            title="Hide delivery ( ] )"
            onClick={onToggle}
          >
            <Icon name="panelRight" size={14} />
          </button>
        )}
      </div>

      <AgentCard agent={agent} now={now} onConnectAgent={onConnectAgent} />

      <div className="replay-actions">
        {agent != null && (
          <button
            ref={primaryRef}
            type="button"
            className="btn btn-primary btn-block"
            disabled={replay.isPending}
            onClick={() => {
              replay.mutate({ mode: 'AGENT' });
            }}
          >
            {replay.isPending && replay.variables.mode === 'AGENT' ? (
              <span className="spinner" aria-hidden="true" />
            ) : (
              <Icon name="replay" size={15} />
            )}
            Replay to {shortTarget(agent.target)}
          </button>
        )}
        {!directOpen ? (
          <button type="button" className="btn btn-block" onClick={openDirect}>
            Replay to a public URL…
          </button>
        ) : (
          <form
            className="direct-form"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              sendDirect();
            }}
          >
            <label className="label" htmlFor={ids.target}>
              Public URL
            </label>
            <input
              ref={targetRef}
              id={ids.target}
              className="input mono"
              type="url"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              placeholder="https://staging.example.com"
              value={target}
              aria-invalid={targetError !== null}
              aria-describedby={ids.targetHelp}
              onChange={(event) => {
                setTarget(event.target.value);
                setTargetError(null);
                replay.reset();
              }}
            />
            <p
              id={ids.targetHelp}
              className={targetError !== null || privateHint ? 'field-error' : 'hint'}
            >
              {targetError ??
                (privateHint
                  ? 'Private and local addresses are refused here. Use the agent to reach localhost.'
                  : parsedUrl !== null
                    ? `Arrives at ${deliveredUrl(parsedUrl, request)}`
                    : 'The captured path is added to it, like the agent does.')}
            </p>
            <div className="row">
              <button type="submit" className="btn btn-md btn-primary" disabled={replay.isPending}>
                {replay.isPending && replay.variables.mode === 'DIRECT' && (
                  <span className="spinner" aria-hidden="true" />
                )}
                Replay
              </button>
              <button
                type="button"
                className="btn btn-md btn-quiet"
                onClick={() => {
                  setDirectOpen(false);
                  setTargetError(null);
                }}
              >
                Cancel
              </button>
            </div>
          </form>
        )}
        {replay.error !== null && (
          <ReplayError
            error={replay.error}
            onConnectAgent={onConnectAgent}
            onRefresh={() => {
              void client.invalidateQueries({ queryKey: queryKeys.detail(session, request.id) });
            }}
          />
        )}
      </div>

      <section className="history" aria-labelledby={ids.history}>
        <h3 id={ids.history}>History</h3>
        <ol className="timeline" aria-live="polite">
          <li>
            <span className="rail-dot" aria-hidden="true" />
            <span className="entry">
              <span className="title">Captured</span>
              <span className="detail">
                {formatTimeMs(request.receivedAt)} · from {request.sourceIp}
              </span>
            </span>
          </li>
          {chronological.map((tracked, index) => (
            <AttemptEntry key={tracked.attempt.id} tracked={tracked} number={index + 1} />
          ))}
        </ol>
        {attempts.length === 0 && <p className="hint">Not replayed yet.</p>}
      </section>
    </aside>
  );
}

function AgentCard({
  agent,
  now,
  onConnectAgent,
}: {
  readonly agent: AgentSessionDto | null | undefined;
  readonly now: number;
  readonly onConnectAgent: () => void;
}) {
  if (agent === undefined) {
    return (
      <div className="agent-card is-idle" role="status">
        <span className="status">
          <span className="dot" aria-hidden="true" />
          Checking for an agent…
        </span>
      </div>
    );
  }
  if (agent === null) {
    return (
      <div className="agent-card is-idle" role="status">
        <span className="status">
          <span className="dot is-idle" aria-hidden="true" />
          No agent connected
        </span>
        <span className="hint">Run the agent on your machine to replay to localhost.</span>
        <button type="button" className="btn btn-md" onClick={onConnectAgent}>
          <Icon name="terminal" size={14} />
          Set up the agent
        </button>
      </div>
    );
  }
  return (
    <div className="agent-card" role="status">
      <span className="status">
        <span className="dot is-ok" aria-hidden="true" />
        Agent connected
      </span>
      <span className="target">
        {agent.label ?? 'agent'} → {agent.target.replace(/^https?:\/\//, '').replace(/\/$/, '')}
      </span>
      <span className="hint">Last seen {formatAgo(agent.lastSeenAt, now)}</span>
    </div>
  );
}

function AttemptEntry({
  tracked,
  number,
}: {
  readonly tracked: TrackedAttempt;
  readonly number: number;
}) {
  const { attempt } = tracked;
  const tone = attemptTone(attempt);
  return (
    <li className={`is-${tone}`}>
      <span className="rail-dot" aria-hidden="true" />
      <span className="entry">
        <span className="title">{attemptTitle(attempt)}</span>
        <span className="detail">
          Replay #{number} {attemptRoute(attempt)} · {formatTimeMs(attempt.createdAt)}
        </span>
        {attempt.status === 'FAILED' && attempt.errorMessage !== null && (
          <span className="detail">{attempt.errorMessage}</span>
        )}
        {attempt.status === 'PENDING' && (tracked.checkPaused || tracked.checkError !== null) && (
          <>
            <span className="detail">
              {tracked.checkError !== null
                ? `Last status check failed: ${tracked.checkError.message}`
                : 'No outcome yet. If the agent stopped, start it again, then check.'}
            </span>
            <button
              type="button"
              className="btn btn-sm"
              disabled={tracked.checking}
              onClick={tracked.checkAgain}
            >
              <Icon name="refresh" size={13} />
              {tracked.checking ? 'Checking…' : 'Check again'}
            </button>
          </>
        )}
      </span>
    </li>
  );
}

function ReplayError({
  error,
  onConnectAgent,
  onRefresh,
}: {
  readonly error: Error;
  readonly onConnectAgent: () => void;
  readonly onRefresh: () => void;
}) {
  if (isApiError(error, 'AGENT_NOT_CONNECTED')) {
    return (
      <Notice title="The agent is no longer connected" tone="warning">
        <p>Nothing was sent. Start the agent again, then replay.</p>
        <button type="button" className="btn btn-sm" onClick={onConnectAgent}>
          Show the agent commands
        </button>
      </Notice>
    );
  }
  if (isApiError(error, 'TARGET_BLOCKED')) {
    return (
      <Notice title="The server refused that address" error={error} tone="warning">
        <p>Direct replay never reaches private or local addresses. Use the agent for those.</p>
      </Notice>
    );
  }
  // No answer, or a server failure: the replay may already have been accepted, so do not claim it
  // was not sent and do not resend automatically.
  if (error instanceof ApiError && (error.status === 0 || error.status >= 500)) {
    return (
      <Notice title="Not sure whether the replay was sent" error={error} tone="warning">
        <p>
          The server may have accepted it before the connection failed. Refresh the history first.
        </p>
        <button type="button" className="btn btn-sm" onClick={onRefresh}>
          <Icon name="refresh" size={13} />
          Refresh history
        </button>
      </Notice>
    );
  }
  return <Notice title="The replay was not sent" error={error} />;
}
