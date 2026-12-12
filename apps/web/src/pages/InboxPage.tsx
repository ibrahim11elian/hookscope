import type { CapturedRequestSummaryDto } from '@hookscope/shared';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';

import { api, isApiError } from '../api/client';
import { AppHeader, onAppLink } from '../components/AppHeader';
import { ConnectAgentPanel } from '../components/ConnectAgentPanel';
import { CopyButton } from '../components/CopyButton';
import { Icon } from '../components/Icons';
import { Notice } from '../components/Notice';
import { RequestDetail, type RequestActions } from '../components/RequestDetail';
import { TokenGate, type GateReason } from '../components/TokenGate';
import { useAgentStatus } from '../hooks/useAgentStatus';
import { useInboxStream, type AccessProblem, type StreamStatus } from '../hooks/useInboxStream';
import { usePanels } from '../hooks/usePanels';
import { shellQuote } from '../lib/agentCommand';
import {
  formatBytes,
  formatCount,
  formatDateTime,
  formatTime,
  formatUntil,
  plural,
  useNow,
} from '../lib/format';
import { inboxPath, useMediaQuery } from '../lib/navigation';
import { parseSearch } from '../lib/searchQuery';
import { queryKeys, type InboxSession } from '../lib/session';
import { forgetToken, lookupToken, rememberToken } from '../lib/tokenStore';

const NARROW = '(max-width: 899px)';

interface Access {
  readonly session: InboxSession | null;
  readonly persisted: boolean;
  readonly gate: GateReason;
  readonly storageCleared: boolean;
  /** The token just forgotten here, kept in memory only so Undo can put it back. */
  readonly undoToken: string | null;
}

export function InboxPage({ inboxId }: { readonly inboxId: string }) {
  const client = useQueryClient();
  const [access, setAccess] = useState<Access>(() => {
    const { token, persisted } = lookupToken(inboxId);
    return {
      session: token === null ? null : { inboxId, token, epoch: 0 },
      persisted,
      gate: 'missing',
      storageCleared: true,
      undoToken: null,
    };
  });
  const [missing, setMissing] = useState(false);
  const epoch = useRef(0);

  // Drop everything cached for this inbox so no data or error from another token survives.
  const clearInbox = useCallback(() => {
    void client.cancelQueries({ queryKey: queryKeys.inbox(inboxId) });
    client.removeQueries({ queryKey: queryKeys.inbox(inboxId) });
  }, [client, inboxId]);

  const open = useCallback(
    (token: string) => {
      clearInbox();
      epoch.current += 1;
      const session = { inboxId, token, epoch: epoch.current };
      setAccess({
        session,
        persisted: rememberToken(inboxId, token),
        gate: 'missing',
        storageCleared: true,
        undoToken: null,
      });
      return session;
    },
    [clearInbox, inboxId],
  );

  const lock = useCallback(
    (gate: GateReason, storageCleared = true, undoToken: string | null = null) => {
      clearInbox();
      setAccess((current) => ({ ...current, session: null, gate, storageCleared, undoToken }));
    },
    [clearInbox],
  );

  const onAccessProblem = useCallback(
    (problem: AccessProblem) => {
      if (problem === 'not-found') setMissing(true);
      else lock('unauthorized');
    },
    [lock],
  );

  if (missing) return <InboxMissing />;

  if (access.session === null) {
    const { undoToken } = access;
    return (
      <div className="app">
        <AppHeader />
        <TokenGate
          inboxId={inboxId}
          reason={access.gate}
          storageCleared={access.storageCleared}
          onOpened={(token, inbox) => {
            const session = open(token);
            client.setQueryData(queryKeys.summary(session), inbox);
          }}
          {...(undoToken === null
            ? {}
            : {
                onUndo: () => {
                  open(undoToken);
                },
              })}
        />
      </div>
    );
  }

  const { session } = access;
  return (
    <Workspace
      key={session.epoch}
      session={session}
      tokenPersisted={access.persisted}
      onAccessProblem={onAccessProblem}
      onForget={() => {
        lock('forgotten', forgetToken(inboxId), session.token);
      }}
    />
  );
}

function InboxMissing() {
  return (
    <div className="app">
      <AppHeader />
      <main id="main" className="gate">
        <div className="gate-card">
          <h1>This inbox is gone</h1>
          <p>
            It does not exist or it has expired. Inboxes last 24 hours; create a new one to keep
            capturing.
          </p>
          <div className="button-row">
            <a className="btn btn-primary" href="/" onClick={onAppLink}>
              Create a new inbox
            </a>
          </div>
        </div>
      </main>
    </div>
  );
}

const STREAM: Record<StreamStatus, { label: string; dot: string }> = {
  connecting: { label: 'Connecting', dot: '' },
  live: { label: 'Listening', dot: 'is-live' },
  reconnecting: { label: 'Reconnecting', dot: '' },
  retrying: { label: 'Interrupted, retrying', dot: 'is-bad' },
  stopped: { label: 'Live updates stopped', dot: 'is-bad' },
};

interface WorkspaceProps {
  readonly session: InboxSession;
  readonly tokenPersisted: boolean;
  readonly onAccessProblem: (problem: AccessProblem) => void;
  readonly onForget: () => void;
}

function useDebounced(value: string, delayMs: number): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebounced(value);
    }, delayMs);
    return () => {
      clearTimeout(timer);
    };
  }, [value, delayMs]);
  return debounced;
}

/** True when a keystroke belongs to a text field or an open dialog, not to page shortcuts. */
function typingInto(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.closest('dialog[open]') !== null) return true;
  return (
    target.isContentEditable ||
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  );
}

function Workspace({ session, tokenPersisted, onAccessProblem, onForget }: WorkspaceProps) {
  const narrow = useMediaQuery(NARROW);
  const [selected, setSelected] = useState<string | null>(null);
  const [view, setView] = useState<'list' | 'detail'>('list');
  const [connectOpen, setConnectOpen] = useState(false);
  const [search, setSearch] = useState('');
  const parsed = parseSearch(useDebounced(search, 250));
  const { q, method } = parsed;
  // The unfiltered list keeps the key '' so live captures land in it; filters get their own key.
  const listKey = method === null ? q : `${q}\u0000${method}`;
  const filtered = listKey !== '';
  // A new effective filter starts a new selection: the open request may not be among the results.
  // Adjusted during render (not in an effect) so there is no extra pass or update loop.
  const [selectionQuery, setSelectionQuery] = useState(listKey);
  if (selectionQuery !== listKey) {
    setSelectionQuery(listKey);
    setSelected(null);
  }
  const now = useNow();
  const rowRefs = useRef(new Map<string, HTMLButtonElement>());
  const searchRef = useRef<HTMLInputElement>(null);
  const detailHeadingRef = useRef<HTMLHeadingElement>(null);
  const actionsRef = useRef<RequestActions>(null);
  const [focusDetail, setFocusDetail] = useState(false);

  const inbox = useQuery({
    queryKey: queryKeys.summary(session),
    queryFn: () => api.inbox(session.inboxId, session.token),
  });
  const requests = useInfiniteQuery({
    queryKey: queryKeys.list(session, listKey),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      api.list(
        session.inboxId,
        session.token,
        {
          limit: 50,
          ...(pageParam !== undefined ? { cursor: pageParam } : {}),
          ...(q !== '' ? { q } : {}),
          ...(method !== null ? { method } : {}),
        },
        signal,
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const detail = useQuery({
    queryKey: queryKeys.detail(session, selected ?? ''),
    queryFn: () => api.detail(selected ?? '', session.token),
    enabled: selected !== null,
  });
  const agent = useAgentStatus(session);
  const stream = useInboxStream(session, onAccessProblem);
  const { panels, toggle: togglePanel } = usePanels();
  // Phones show one pane at a time, so collapsing only applies with panes side by side.
  const listOpen = narrow || panels.list;
  const deliveryOpen = narrow || panels.delivery;

  const items = useMemo(() => {
    const seen = new Set<string>();
    const unique: CapturedRequestSummaryDto[] = [];
    for (const page of requests.data?.pages ?? []) {
      for (const item of page.items) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        unique.push(item);
      }
    }
    return unique;
  }, [requests.data]);

  // Rows that arrive after the first load get a brief highlight.
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (requests.isPending) return;
    seen.current ??= new Set();
    for (const item of items) seen.current.add(item.id);
  }, [items, requests.isPending]);

  // A refused token or a vanished inbox, reported by any query, ends this session.
  const accessErrors = [inbox.error, requests.error, detail.error, agent.error];
  const unauthorized = accessErrors.some((error) => isApiError(error, 'UNAUTHORIZED'));
  const inboxGone = isApiError(inbox.error, 'NOT_FOUND');
  useEffect(() => {
    if (unauthorized) onAccessProblem('unauthorized');
    else if (inboxGone) onAccessProblem('not-found');
  }, [unauthorized, inboxGone, onAccessProblem]);

  // Desktop keeps a request open; small screens wait for an explicit choice.
  const first = items[0];
  useEffect(() => {
    if (!narrow && selected === null && first !== undefined) setSelected(first.id);
  }, [narrow, selected, first]);

  useEffect(() => {
    if (!focusDetail || detailHeadingRef.current === null) return;
    detailHeadingRef.current.focus();
    setFocusDetail(false);
  }, [focusDetail, detail.data, view]);

  // Page shortcuts: / searches, R replays, C copies as cURL, [ and ] hide or show the side panels.
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent): void => {
      if (event.metaKey || event.ctrlKey || event.altKey || typingInto(event.target)) return;
      if (event.key === '/') {
        event.preventDefault();
        if (!narrow && !panels.list) togglePanel('list');
        requestAnimationFrame(() => searchRef.current?.focus());
      } else if (event.key === '[' && !narrow) {
        togglePanel('list');
      } else if (event.key === ']' && !narrow) {
        togglePanel('delivery');
      } else if (event.key === 'r' || event.key === 'R') {
        actionsRef.current?.replay();
      } else if (event.key === 'c' || event.key === 'C') {
        actionsRef.current?.copyCurl();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
    };
  }, [narrow, panels.list, togglePanel]);

  const openRequest = (id: string, moveFocus: boolean): void => {
    setSelected(id);
    if (narrow) {
      setView('detail');
      setFocusDetail(true);
    } else if (moveFocus) {
      setFocusDetail(true);
    }
  };

  const backToList = (): void => {
    setView('list');
    const row = selected === null ? undefined : rowRefs.current.get(selected);
    requestAnimationFrame(() => {
      row?.focus();
    });
  };

  const onListKey = (event: KeyboardEvent<HTMLUListElement>): void => {
    const keys = ['ArrowDown', 'ArrowUp', 'Home', 'End'];
    if (!keys.includes(event.key) || items.length === 0) return;
    event.preventDefault();
    const active = document.activeElement;
    const current = items.findIndex((item) => rowRefs.current.get(item.id) === active);
    const index =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? items.length - 1
          : Math.max(0, Math.min(items.length - 1, current + (event.key === 'ArrowDown' ? 1 : -1)));
    const next = items[index];
    if (next === undefined) return;
    rowRefs.current.get(next.id)?.focus();
    if (!narrow) setSelected(next.id);
  };

  const summary = inbox.data;
  const rovingId =
    selected !== null && items.some((item) => item.id === selected) ? selected : first?.id;
  const expiresIn = summary === undefined ? null : formatUntil(summary.expiresAt, now);
  const status = STREAM[stream];
  const empty =
    !filtered &&
    search.trim() === '' &&
    !requests.isPending &&
    !requests.isError &&
    items.length === 0;

  const header = (
    <AppHeader
      context={
        <div className="crumb">
          <h1>{summary?.name ?? (inbox.isPending ? 'Loading…' : 'Untitled inbox')}</h1>
          {summary !== undefined && (
            <span title={`Expires ${formatDateTime(summary.expiresAt)}`}>
              {expiresIn === null ? 'expired' : `expires in ${expiresIn}`}
            </span>
          )}
        </div>
      }
      center={
        summary !== undefined && !empty ? (
          <div className="capture-pill">
            <span id="capture-url-label">Capture URL</span>
            <code aria-labelledby="capture-url-label" title={summary.captureUrl}>
              {summary.captureUrl}
            </code>
            <CopyButton
              value={summary.captureUrl}
              label="Copy"
              accessibleLabel="Copy capture URL"
              copiedMessage="Capture URL copied"
              className="btn btn-sm btn-primary"
            />
          </div>
        ) : undefined
      }
    >
      <span className="stream-status" role="status" title={status.label}>
        <span className={`dot ${status.dot}`} aria-hidden="true" />
        <span className="label">{status.label}</span>
      </span>
      <button
        type="button"
        className="btn btn-md"
        aria-haspopup="dialog"
        onClick={() => {
          setConnectOpen(true);
        }}
      >
        <Icon name="terminal" size={14} />
        <span className="label">Agent and token</span>
      </button>
    </AppHeader>
  );

  const connectSheet = connectOpen && (
    <ConnectAgentPanel
      session={session}
      captureUrl={summary?.captureUrl ?? null}
      tokenPersisted={tokenPersisted}
      onClose={() => {
        setConnectOpen(false);
      }}
      onForget={onForget}
    />
  );

  if (empty && summary !== undefined) {
    return (
      <div className="app">
        {header}
        <main id="main" style={{ flex: 1 }}>
          <Onboarding
            session={session}
            captureUrl={summary.captureUrl}
            tokenPersisted={tokenPersisted}
          />
        </main>
        {connectSheet}
      </div>
    );
  }

  return (
    <div className="app">
      {header}
      <div
        className="workspace"
        data-view={narrow ? view : 'both'}
        data-list={listOpen ? 'open' : 'closed'}
      >
        {!listOpen && (
          <aside className="list-pane is-collapsed" aria-label="Captured requests">
            <button
              type="button"
              className="btn btn-icon"
              aria-label="Show the request list"
              aria-expanded={false}
              title="Show the request list ( [ )"
              onClick={() => {
                togglePanel('list');
              }}
            >
              <Icon name="panelLeft" size={15} />
            </button>
            {summary !== undefined && (
              <span
                className="collapsed-count"
                title={plural(summary.requestCount, 'request', 'requests')}
              >
                {formatCount(summary.requestCount)}
              </span>
            )}
          </aside>
        )}
        <aside className="list-pane" aria-label="Captured requests" hidden={!listOpen}>
          <div className="list-head">
            {summary === undefined && !inbox.isPending && (
              <Notice
                title="The inbox could not be loaded"
                error={inbox.error}
                onRetry={() => void inbox.refetch()}
                retrying={inbox.isFetching}
              />
            )}
            <div className="search" role="search">
              <Icon name="search" size={14} />
              <label className="visually-hidden" htmlFor="request-search">
                Filter requests by path or body, or method:PUT
              </label>
              <input
                ref={searchRef}
                id="request-search"
                type="search"
                value={search}
                maxLength={200}
                placeholder="Filter path or body, or method:PUT"
                autoComplete="off"
                spellCheck={false}
                onChange={(event) => {
                  setSearch(event.target.value);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Escape' && search !== '') {
                    event.preventDefault();
                    setSearch('');
                  }
                }}
              />
              {search === '' ? (
                <kbd aria-hidden="true">/</kbd>
              ) : (
                <button
                  type="button"
                  className="btn btn-icon"
                  aria-label="Clear the filter"
                  onClick={() => {
                    setSearch('');
                    searchRef.current?.focus();
                  }}
                >
                  <Icon name="close" size={12} />
                </button>
              )}
            </div>
            <div className="list-meta">
              <p className="list-count" role="status">
                {parsed.badMethod !== null
                  ? `“${parsed.badMethod}” is not a method Hookscope captures.`
                  : requests.isFetching && filtered
                    ? 'Filtering…'
                    : filtered
                      ? `${plural(items.length, 'match', 'matches')}${requests.hasNextPage ? ' so far' : ''}`
                      : summary !== undefined
                        ? `${plural(summary.requestCount, 'request', 'requests')}, newest first`
                        : ''}
              </p>
              <button
                type="button"
                className="btn btn-icon btn-sm panel-toggle"
                aria-label="Hide the request list"
                aria-expanded={true}
                title="Hide the request list ( [ )"
                onClick={() => {
                  togglePanel('list');
                }}
              >
                <Icon name="panelLeft" size={14} />
              </button>
            </div>
          </div>

          <div className="list-scroll">
            {requests.isPending ? (
              <ul className="request-list" aria-busy="true" aria-label="Loading requests">
                {[0, 1, 2, 3, 4, 5].map((index) => (
                  <li key={index} className="request-row is-skeleton" aria-hidden="true">
                    <span className="skeleton" />
                    <span className="skeleton" />
                    <span className="skeleton" />
                  </li>
                ))}
              </ul>
            ) : requests.isError && items.length === 0 ? (
              <div className="list-state">
                <Notice
                  title="Requests could not be loaded"
                  error={requests.error}
                  onRetry={() => void requests.refetch()}
                  retrying={requests.isFetching}
                />
              </div>
            ) : items.length === 0 ? (
              <div className="list-state">
                <strong>Nothing matches</strong>
                <p>
                  No request
                  {method !== null && ` with method ${method}`}
                  {q !== '' && ` contains “${q}” in its path or body`}.
                </p>
                <button
                  type="button"
                  className="btn btn-md"
                  onClick={() => {
                    setSearch('');
                  }}
                >
                  Clear the filter
                </button>
              </div>
            ) : (
              <ul
                className="request-list"
                aria-label="Requests, newest first"
                onKeyDown={onListKey}
              >
                {items.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      ref={(element) => {
                        if (element === null) rowRefs.current.delete(item.id);
                        else rowRefs.current.set(item.id, element);
                      }}
                      className={`request-row${seen.current !== null && !seen.current.has(item.id) ? ' is-new' : ''}`}
                      aria-current={item.id === selected ? 'true' : undefined}
                      tabIndex={item.id === rovingId ? 0 : -1}
                      onClick={() => {
                        openRequest(item.id, false);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' && !narrow) {
                          event.preventDefault();
                          openRequest(item.id, true);
                        }
                      }}
                    >
                      <time
                        className="time"
                        dateTime={item.receivedAt}
                        title={formatDateTime(item.receivedAt)}
                      >
                        {formatTime(item.receivedAt)}
                      </time>
                      <span className="method">{item.method}</span>
                      <span className="path" title={item.path}>
                        {item.path === '' ? '/' : item.path}
                      </span>
                      {item.replayCount > 0 ? (
                        <span
                          className="side is-replayed"
                          title={plural(item.replayCount, 'replay', 'replays')}
                        >
                          replayed
                        </span>
                      ) : (
                        <span className="side">{formatBytes(item.bodySize)}</span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            )}

            {requests.hasNextPage && (
              <div className="list-more">
                {requests.isFetchNextPageError && (
                  <p className="field-error">Older requests could not be loaded.</p>
                )}
                <button
                  type="button"
                  className="btn btn-md btn-block"
                  disabled={requests.isFetchingNextPage}
                  onClick={() => void requests.fetchNextPage()}
                >
                  {requests.isFetchingNextPage
                    ? 'Loading…'
                    : requests.isFetchNextPageError
                      ? 'Try again'
                      : 'Load older requests'}
                </button>
              </div>
            )}
          </div>
          {items.length > 0 && (
            <p className="list-foot" aria-hidden="true">
              <kbd>↑</kbd>
              <kbd>↓</kbd> move · <kbd>R</kbd> replay · <kbd>C</kbd> cURL · <kbd>[</kbd>
              <kbd>]</kbd> panels
            </p>
          )}
        </aside>

        <main id="main" className="detail-pane" tabIndex={-1}>
          {narrow && view === 'detail' && (
            <div className="back-bar">
              <button type="button" className="btn btn-md btn-quiet" onClick={backToList}>
                <Icon name="back" size={14} />
                All requests
              </button>
            </div>
          )}

          {selected === null ? (
            items.length === 0 && !requests.isPending ? (
              <div className="detail-empty">
                <h2>No request to show</h2>
                <p>Clear the filter to see every request.</p>
              </div>
            ) : (
              <div className="detail-empty">
                <h2>Pick a request</h2>
                <p>Its raw form, signature check and replays appear here.</p>
              </div>
            )
          ) : detail.data !== undefined ? (
            <RequestDetail
              key={detail.data.id}
              session={session}
              request={detail.data}
              captureUrl={summary?.captureUrl ?? null}
              agent={agent.data === undefined ? undefined : agent.data.agent}
              headingRef={detailHeadingRef}
              actionsRef={actionsRef}
              deliveryOpen={deliveryOpen}
              onToggleDelivery={
                narrow
                  ? undefined
                  : () => {
                      togglePanel('delivery');
                    }
              }
              onConnectAgent={() => {
                setConnectOpen(true);
              }}
            />
          ) : detail.isError ? (
            <div className="detail-empty">
              {isApiError(detail.error, 'NOT_FOUND') ? (
                <Notice title="This request is no longer available" tone="warning">
                  <p>An inbox keeps its newest requests; older ones are removed to make room.</p>
                </Notice>
              ) : (
                <Notice
                  title="The request could not be loaded"
                  error={detail.error}
                  onRetry={() => void detail.refetch()}
                  retrying={detail.isFetching}
                />
              )}
            </div>
          ) : (
            <div className="detail-loading" aria-busy="true" aria-label="Loading request">
              <span className="skeleton" style={{ width: '45%', height: 18 }} />
              <span className="skeleton" style={{ width: '70%' }} />
              <span className="skeleton" style={{ height: 220 }} />
            </div>
          )}
        </main>
      </div>
      {connectSheet}
    </div>
  );
}

function Onboarding({
  session,
  captureUrl,
  tokenPersisted,
}: {
  readonly session: InboxSession;
  readonly captureUrl: string;
  readonly tokenPersisted: boolean;
}) {
  const command = [
    'curl -X POST \\',
    `    ${shellQuote(`${captureUrl}/test`)} \\`,
    "    -H 'content-type: application/json' \\",
    `    -d '{"hello":"hookscope"}'`,
  ].join('\n');
  const link = `${window.location.origin}${inboxPath(session.inboxId)}#t=${encodeURIComponent(session.token)}`;

  return (
    <section className="onboard" aria-labelledby="onboard-heading">
      <div className="onboard-main">
        <h2 id="onboard-heading">Waiting for the first request</h2>
        <p>
          Give this URL to the service that sends webhooks. Any method and any path after it are
          captured. Requests appear here the moment they arrive; you don’t need to refresh.
        </p>
        <div className="field">
          <span className="label" id="big-url-label">
            Capture URL
          </span>
          <div className="big-url">
            <code aria-labelledby="big-url-label">{captureUrl}</code>
            <CopyButton
              value={captureUrl}
              label="Copy URL"
              copiedMessage="URL copied"
              className="btn btn-primary"
            />
          </div>
        </div>
        <div className="keep-card">
          <h3>Keep this inbox</h3>
          <p>
            {tokenPersisted
              ? 'Its token is saved in this browser only.'
              : 'This browser could not save its token, so it lasts only while this tab is open.'}{' '}
            To open it somewhere else, save the full link. It contains the token, so treat it like a
            password.
          </p>
          <CopyButton
            value={link}
            label="Copy link with token"
            copiedMessage="Link copied"
            className="btn btn-md"
          />
        </div>
      </div>

      <div className="onboard-side">
        <div className="section-head">
          <h3>Or send one yourself</h3>
          <CopyButton value={command} label="Copy" copiedMessage="Copied" className="btn btn-sm" />
        </div>
        <pre className="term">
          <span className="d">$</span> {command}
        </pre>
        <div className="ghost-list" aria-hidden="true">
          {[0.9, 0.7, 0.8, 0.6].map((width, index) => (
            <span key={index}>
              <i />
              <i />
              <i style={{ width: `${String(width * 100)}%` }} />
            </span>
          ))}
        </div>
        <p className="hint">Captured requests are listed here, newest first.</p>
      </div>
    </section>
  );
}
