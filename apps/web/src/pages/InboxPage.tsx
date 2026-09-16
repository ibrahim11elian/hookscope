import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';

import { api } from '../api/client';
import { RequestDetail } from '../components/RequestDetail';
import { useInboxStream } from '../hooks/useInboxStream';
import { storeToken } from '../lib/tokenStore';

interface Props {
  readonly inboxId: string;
  readonly initialToken: string | null;
}

export function InboxPage({ inboxId, initialToken }: Props) {
  const [token, setToken] = useState(initialToken);
  const [tokenInput, setTokenInput] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  if (token === null) {
    return (
      <main className="restore-gate">
        <a className="brand" href="/">
          <span className="brand-mark">
            <i />
            <i />
            <i />
          </span>
          Hookscope
        </a>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            storeToken(inboxId, tokenInput);
            setToken(tokenInput);
          }}
        >
          <h1>This inbox needs its capability token.</h1>
          <p>
            The token was shown once when the inbox was created. It is not recoverable from the
            server.
          </p>
          <input
            aria-label="Capability token"
            autoComplete="current-password"
            type="password"
            value={tokenInput}
            onChange={(event) => {
              setTokenInput(event.target.value);
            }}
            required
          />
          <button className="primary-button" type="submit">
            Open inbox
          </button>
        </form>
      </main>
    );
  }

  return (
    <AuthenticatedInbox
      inboxId={inboxId}
      token={token}
      selected={selected}
      setSelected={setSelected}
      query={query}
      setQuery={setQuery}
    />
  );
}

interface AuthenticatedProps {
  readonly inboxId: string;
  readonly token: string;
  readonly selected: string | null;
  readonly setSelected: (id: string) => void;
  readonly query: string;
  readonly setQuery: (query: string) => void;
}

function AuthenticatedInbox(props: AuthenticatedProps) {
  const { inboxId, token, selected, setSelected, query, setQuery } = props;
  const inbox = useQuery({
    queryKey: ['inbox', inboxId],
    queryFn: () => api.inbox(inboxId, token),
  });
  const requests = useInfiniteQuery({
    queryKey: ['requests', inboxId, query],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      api.list(inboxId, token, {
        limit: 50,
        ...(pageParam !== undefined ? { cursor: pageParam } : {}),
        ...(query.trim() ? { q: query.trim() } : {}),
      }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const items = useMemo(
    () => requests.data?.pages.flatMap((page) => page.items) ?? [],
    [requests.data],
  );
  const detail = useQuery({
    queryKey: ['request', selected],
    queryFn: () => {
      if (selected === null) throw new Error('Select a request before loading its detail.');
      return api.detail(selected, token);
    },
    enabled: selected !== null,
  });
  const stream = useInboxStream(inboxId, token);

  useEffect(() => {
    if (selected === null && items[0] !== undefined) setSelected(items[0].id);
  }, [items, selected, setSelected]);

  const moveSelection = (direction: 1 | -1) => {
    const current = items.findIndex((item) => item.id === selected);
    const next = items[Math.max(0, Math.min(items.length - 1, current + direction))];
    if (next !== undefined) setSelected(next.id);
  };
  const focusDetail = (): void => {
    requestAnimationFrame(() => document.getElementById('request-detail-heading')?.focus());
  };

  return (
    <main className="app-shell">
      <aside className="signal-rail">
        <a className="brand compact" href="/" aria-label="Hookscope home">
          <span className="brand-mark">
            <i />
            <i />
            <i />
          </span>
          <span>Hookscope</span>
        </a>
        <div className="rail-pulse" aria-hidden="true">
          {Array.from({ length: 13 }, (_, index) => (
            <i key={index} />
          ))}
        </div>
        <span className={`stream-dot is-${stream}`}>{stream}</span>
      </aside>

      <section className="request-column">
        <header className="inbox-header">
          <div>
            <p>Inbox</p>
            <h1>{inbox.data?.name ?? 'Untitled inbox'}</h1>
          </div>
          <span>{inbox.data?.requestCount ?? items.length} requests</span>
        </header>
        {inbox.data !== undefined && (
          <div className="capture-url">
            <code>{inbox.data.captureUrl}</code>
            <button
              onClick={() => void navigator.clipboard.writeText(inbox.data.captureUrl)}
              aria-label="Copy capture URL"
            >
              Copy
            </button>
          </div>
        )}
        <input
          className="search-input"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
          }}
          placeholder="Filter path, headers, or body"
          aria-label="Filter requests"
        />

        <div
          className="request-list"
          role="listbox"
          tabIndex={0}
          aria-activedescendant={selected === null ? undefined : `request-${selected}`}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              moveSelection(1);
            }
            if (event.key === 'ArrowUp') {
              event.preventDefault();
              moveSelection(-1);
            }
            if (event.key === 'Enter' && selected !== null) {
              event.preventDefault();
              focusDetail();
            }
          }}
        >
          {requests.isPending && <div className="state-panel">Loading captured requests…</div>}
          {requests.error !== null && (
            <div className="state-panel is-error">
              <strong>Requests could not be loaded.</strong>
              <span>{requests.error.message}</span>
            </div>
          )}
          {!requests.isPending && requests.error === null && items.length === 0 && (
            <div className="state-panel">
              <strong>Waiting for the first signal.</strong>
              <span>Send any HTTP request to the capture URL above.</span>
            </div>
          )}
          {items.map((item) => (
            <button
              id={`request-${item.id}`}
              role="option"
              tabIndex={-1}
              aria-selected={item.id === selected}
              className="request-row"
              key={item.id}
              onClick={() => {
                setSelected(item.id);
                focusDetail();
              }}
            >
              <span className={`method method-${item.method.toLowerCase()}`}>{item.method}</span>
              <span className="request-path">{item.path}</span>
              <time>
                {new Date(item.receivedAt).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit',
                })}
              </time>
              <small>{item.bodySize.toLocaleString()} B</small>
            </button>
          ))}
          {requests.hasNextPage && (
            <button
              className="load-more"
              disabled={requests.isFetchingNextPage}
              onClick={() => void requests.fetchNextPage()}
            >
              {requests.isFetchingNextPage ? 'Loading…' : 'Load older requests'}
            </button>
          )}
        </div>
      </section>

      <section className="detail-column">
        {selected === null && (
          <div className="detail-empty">
            <span>↯</span>
            <h2>Select a captured request</h2>
            <p>
              The byte-perfect body, headers, signature tools, and replay history will appear here.
            </p>
          </div>
        )}
        {detail.isPending && selected !== null && (
          <div className="detail-empty">Loading request…</div>
        )}
        {detail.error !== null && (
          <div className="detail-empty">
            <h2>Request could not be loaded</h2>
            <p>{detail.error.message}</p>
          </div>
        )}
        {detail.data !== undefined && (
          <RequestDetail key={detail.data.id} request={detail.data} token={token} />
        )}
      </section>
    </main>
  );
}
