import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';

import { api, isApiError } from '../api/client';
import { formatUntil, useNow } from '../lib/format';
import { inboxPath, navigate } from '../lib/navigation';
import { queryKeys } from '../lib/session';
import { forgetToken, rememberToken, savedInboxIds, savedToken } from '../lib/tokenStore';
import { onAppLink } from './AppHeader';
import { Notice } from './Notice';
import { Sheet } from './Sheet';

/** Accepts a bare inbox ID or a pasted inbox link, with or without its `#t=` token. */
function parseInboxInput(value: string): { inboxId: string; token: string | null } {
  const trimmed = value.trim();
  const match = /\/inbox\/([^/?#]+)/.exec(trimmed);
  const inboxId = match?.[1] === undefined ? trimmed : decodeURIComponent(match[1]);
  const fragment = /#t=([^&\s]+)/.exec(trimmed);
  return { inboxId, token: fragment?.[1] === undefined ? null : decodeURIComponent(fragment[1]) };
}

export function InboxesSheet({ onClose }: { readonly onClose: () => void }) {
  const [ids, setIds] = useState(savedInboxIds);

  return (
    <Sheet
      title="Your inboxes"
      description="Inboxes whose token is saved in this browser. Nothing is stored on an account."
      onClose={onClose}
    >
      <section className="sheet-section" aria-labelledby="saved-heading">
        <div className="section-head">
          <h3 id="saved-heading">Saved here</h3>
        </div>
        {ids.length === 0 ? (
          <p className="hint">
            None yet. An inbox you create is saved in this browser until you forget it or it
            expires.
          </p>
        ) : (
          <ul className="saved-list">
            {ids.map((id) => (
              <SavedInbox
                key={id}
                inboxId={id}
                onForget={() => {
                  forgetToken(id);
                  setIds(savedInboxIds());
                }}
              />
            ))}
          </ul>
        )}
      </section>
      <OpenWithToken />
    </Sheet>
  );
}

/** One saved inbox, named by the server: its name, request count and time left. */
function SavedInbox({
  inboxId,
  onForget,
}: {
  readonly inboxId: string;
  readonly onForget: () => void;
}) {
  const now = useNow(60_000);
  const token = savedToken(inboxId);
  const summary = useQuery({
    queryKey: [...queryKeys.inbox(inboxId), 'saved-summary'],
    queryFn: () => api.inbox(inboxId, token ?? ''),
    enabled: token !== null,
    retry: false,
    staleTime: 30_000,
  });
  const data = summary.data;
  const gone = isApiError(summary.error, 'NOT_FOUND');
  const refused = isApiError(summary.error, 'UNAUTHORIZED');
  const left = data === undefined ? null : formatUntil(data.expiresAt, now);
  const name = data?.name ?? (summary.isPending ? 'Loading…' : 'Untitled inbox');

  return (
    <li className={gone ? 'is-gone' : undefined}>
      <span className="saved-main">
        {gone ? (
          <span className="saved-name">Expired inbox</span>
        ) : (
          <a className="saved-name" href={inboxPath(inboxId)} onClick={onAppLink}>
            {name}
          </a>
        )}
        <span className="saved-meta">
          {gone
            ? 'Deleted on the server. Forget it to clear this list.'
            : refused
              ? 'The saved token was refused.'
              : data === undefined
                ? inboxId
                : `${data.requestCount === 1 ? '1 request' : `${String(data.requestCount)} requests`} · ${left === null ? 'expired' : `expires in ${left}`}`}
        </span>
      </span>
      <button
        type="button"
        className="btn btn-sm btn-quiet"
        aria-label={`Forget ${data?.name ?? 'this inbox'} in this browser`}
        onClick={onForget}
      >
        Forget
      </button>
    </li>
  );
}

function OpenWithToken() {
  const client = useQueryClient();
  const [inbox, setInbox] = useState('');
  const [token, setToken] = useState('');
  const ids = { heading: useId(), inbox: useId(), token: useId(), help: useId() };
  const parsed = parseInboxInput(inbox);
  const effectiveToken = token.trim() === '' ? (parsed.token ?? '') : token.trim();
  const open = useMutation({
    mutationFn: (input: { inboxId: string; token: string }) =>
      api.inbox(input.inboxId, input.token),
    onSuccess: (summary, input) => {
      rememberToken(input.inboxId, input.token);
      client.setQueryData(queryKeys.summary({ ...input, epoch: 0 }), summary);
      navigate(inboxPath(input.inboxId));
    },
  });

  const errorText = isApiError(open.error, 'UNAUTHORIZED')
    ? 'That token does not open this inbox. Check that you copied all of it.'
    : isApiError(open.error, 'NOT_FOUND') || isApiError(open.error, 'VALIDATION_FAILED')
      ? 'No inbox with that ID exists. It may have expired.'
      : null;

  return (
    <form
      className="sheet-section ruled"
      aria-labelledby={ids.heading}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (parsed.inboxId !== '' && effectiveToken !== '') {
          open.mutate({ inboxId: parsed.inboxId, token: effectiveToken });
        }
      }}
    >
      <div className="section-head">
        <h3 id={ids.heading}>Open another inbox</h3>
      </div>
      <div className="field">
        <label htmlFor={ids.inbox}>Inbox link or ID</label>
        <input
          id={ids.inbox}
          className="input mono"
          autoComplete="off"
          spellCheck={false}
          value={inbox}
          onChange={(event) => {
            setInbox(event.target.value);
            open.reset();
          }}
        />
      </div>
      {parsed.token === null && (
        <div className="field">
          <label htmlFor={ids.token}>Token</label>
          <input
            id={ids.token}
            className="input mono"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={token}
            aria-describedby={ids.help}
            onChange={(event) => {
              setToken(event.target.value);
              open.reset();
            }}
          />
          <p id={ids.help} className="hint">
            A link copied with “Copy link with token” already contains it.
          </p>
        </div>
      )}
      {errorText !== null && (
        <p className="field-error" role="alert">
          {errorText}
        </p>
      )}
      {open.error !== null && errorText === null && (
        <Notice title="The inbox could not be opened" error={open.error} />
      )}
      <div className="button-row">
        <button
          type="submit"
          className="btn btn-primary"
          disabled={open.isPending || parsed.inboxId === '' || effectiveToken === ''}
        >
          {open.isPending ? 'Checking…' : 'Open inbox'}
        </button>
      </div>
    </form>
  );
}
