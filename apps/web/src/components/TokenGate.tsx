import type { InboxDto } from '@hookscope/shared';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';

import { api, isApiError } from '../api/client';
import { onAppLink } from './AppHeader';
import { Icon } from './Icons';
import { Notice } from './Notice';

export type GateReason = 'missing' | 'unauthorized' | 'forgotten';

interface Props {
  readonly inboxId: string;
  readonly reason: GateReason;
  readonly storageCleared: boolean;
  readonly onOpened: (token: string, inbox: InboxDto) => void;
  /** Present right after the user forgot this inbox here: puts the token back. */
  readonly onUndo?: () => void;
}

const INTROS: Record<GateReason, string> = {
  missing:
    'This browser has no token for this inbox. Paste the token, or open the link you saved with it.',
  unauthorized: 'The saved token was refused. It may be mistyped or belong to another inbox.',
  forgotten: 'This browser no longer has the token. Paste it to open the inbox again.',
};

export function TokenGate({ inboxId, reason, storageCleared, onOpened, onUndo }: Props) {
  const [token, setToken] = useState('');
  const [show, setShow] = useState(false);
  const inputId = useId();
  const helpId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const check = useMutation({
    mutationFn: (value: string) => api.inbox(inboxId, value),
    onSuccess: (inbox, value) => {
      onOpened(value, inbox);
    },
  });

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  const error = check.error;
  const errorText = isApiError(error, 'UNAUTHORIZED')
    ? 'That token does not open this inbox. Check that you copied all of it.'
    : isApiError(error, 'NOT_FOUND')
      ? 'This inbox does not exist or has expired.'
      : null;

  return (
    <main id="main" className="gate">
      <div className="gate-card">
        <h1 ref={headingRef} tabIndex={-1}>
          {reason === 'forgotten' ? 'Inbox forgotten in this browser' : 'Open this inbox'}
        </h1>
        <p>{INTROS[reason]}</p>
        {onUndo !== undefined && (
          <div className="notice" role="status">
            <div className="notice-body">
              <strong>Forgot it by mistake?</strong>
              <button type="button" className="btn btn-md" onClick={onUndo}>
                Undo
              </button>
            </div>
          </div>
        )}
        {reason === 'forgotten' && !storageCleared && (
          <Notice title="Browser storage could not be cleared" tone="warning">
            <p>The token is gone from this tab, but the browser blocked removing its saved copy.</p>
          </Notice>
        )}
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            const value = token.trim();
            if (value !== '') check.mutate(value);
          }}
        >
          <div className="field">
            <label htmlFor={inputId}>Token</label>
            <div className="input-group" data-invalid={errorText !== null}>
              <input
                id={inputId}
                type={show ? 'text' : 'password'}
                autoComplete="off"
                spellCheck={false}
                value={token}
                aria-invalid={errorText !== null}
                aria-describedby={helpId}
                onChange={(event) => {
                  setToken(event.target.value);
                  check.reset();
                }}
              />
              <button
                type="button"
                className="btn btn-icon"
                aria-pressed={show}
                aria-label={show ? 'Hide token' : 'Show token'}
                onClick={() => {
                  setShow((value) => !value);
                }}
              >
                <Icon name={show ? 'eyeOff' : 'eye'} />
              </button>
            </div>
            <p id={helpId} className={errorText === null ? 'hint' : 'field-error'}>
              {errorText ?? (
                <>
                  Inbox <code>{inboxId}</code>. The server keeps only a hash of the token, so it
                  can’t show it again.
                </>
              )}
            </p>
          </div>
          {error !== null && errorText === null && (
            <Notice title="The token could not be checked" error={error} />
          )}
          <div className="button-row">
            <button
              type="submit"
              className="btn btn-primary"
              disabled={check.isPending || token.trim() === ''}
            >
              {check.isPending ? 'Checking…' : 'Open inbox'}
            </button>
            <a className="btn btn-quiet" href="/" onClick={onAppLink}>
              Back to the start page
            </a>
          </div>
        </form>
      </div>
    </main>
  );
}
