import { useId, useState } from 'react';

import { useAgentStatus } from '../hooks/useAgentStatus';
import {
  INSTALL_COMMANDS,
  agentCommandLines,
  apiBaseFromCaptureUrl,
  maskToken,
  parseHttpUrl,
} from '../lib/agentCommand';
import type { InboxSession } from '../lib/session';
import { CopyButton } from './CopyButton';
import { Sheet } from './Sheet';

interface Props {
  readonly session: InboxSession;
  readonly captureUrl: string | null;
  readonly tokenPersisted: boolean;
  readonly onClose: () => void;
  readonly onForget: () => void;
}

const DEFAULT_TARGET = 'http://localhost:3000';

function apiUrlFor(captureUrl: string | null): string {
  if (captureUrl === null) return window.location.origin;
  try {
    return apiBaseFromCaptureUrl(captureUrl);
  } catch {
    return window.location.origin;
  }
}

export function ConnectAgentPanel({
  session,
  captureUrl,
  tokenPersisted,
  onClose,
  onForget,
}: Props) {
  const agent = useAgentStatus(session, true);
  const [target, setTarget] = useState(DEFAULT_TARGET);
  const [confirming, setConfirming] = useState(false);
  const ids = { target: useId(), targetHelp: useId(), run: useId(), token: useId() };

  const parsed = parseHttpUrl(target);
  const targetError = typeof parsed === 'string' ? parsed : null;
  const lines = agentCommandLines({
    apiUrl: apiUrlFor(captureUrl),
    inboxId: session.inboxId,
    target:
      typeof parsed === 'string' ? target.trim() || DEFAULT_TARGET : parsed.href.replace(/\/$/, ''),
  });
  const connected = agent.data?.agent ?? null;

  return (
    <Sheet
      title="Replay to localhost"
      description="Run the agent on the machine where your server runs. It connects out to Hookscope, so you don’t open any ports."
      onClose={onClose}
    >
      <div className={`agent-status${connected === null ? '' : ' is-ok'}`} role="status">
        {connected === null ? (
          <>
            <span className="dot is-idle" aria-hidden="true" />
            {agent.isPending
              ? 'Checking for an agent…'
              : 'No agent connected yet. This updates by itself when one connects.'}
          </>
        ) : (
          <>
            <span className="dot is-ok" aria-hidden="true" />
            <span>
              Agent connected: <code>{connected.label ?? 'agent'}</code> delivering to{' '}
              <code>{connected.target}</code>
            </span>
          </>
        )}
      </div>

      <div className="field">
        <label htmlFor={ids.target}>Your local server</label>
        <input
          id={ids.target}
          className="input mono"
          type="url"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          value={target}
          aria-invalid={targetError !== null}
          aria-describedby={ids.targetHelp}
          onChange={(event) => {
            setTarget(event.target.value);
          }}
        />
        <p id={ids.targetHelp} className={targetError === null ? 'hint' : 'field-error'}>
          {targetError ??
            'The captured path is added to it: a request to …/stripe/events arrives at this address followed by /stripe/events.'}
        </p>
      </div>

      <section className="sheet-section" aria-labelledby={ids.run}>
        <div className="section-head">
          <h3 id={ids.run}>Run in a terminal</h3>
          <CopyButton
            value={lines.join('\n')}
            label="Copy commands"
            copiedMessage="Commands copied"
            className="btn btn-sm"
          />
        </div>
        <pre className="term" aria-label="Agent commands">
          {lines.map((line) => (
            <span key={line}>
              <span className="d">$</span> {line}
              {'\n'}
            </span>
          ))}
        </pre>
        <p className="hint">
          The first line waits for you to paste the token below and keeps it out of your shell
          history. The copied commands never include it.
        </p>
        <details className="disclosure">
          <summary>
            Don’t have <code>hookscope</code> yet? It’s built from the repository.
          </summary>
          <p>
            It isn’t published to npm yet. From a checkout of the repository, build it and add an
            alias for this shell:
          </p>
          <pre className="term">{INSTALL_COMMANDS}</pre>
        </details>
      </section>

      <section className="sheet-section ruled" aria-labelledby={ids.token}>
        <div className="section-head">
          <h3 id={ids.token}>Inbox token</h3>
        </div>
        <div className="token-row">
          <code aria-label="Inbox token, hidden except its last four characters">
            {maskToken(session.token)}
          </code>
          <CopyButton
            value={session.token}
            label="Copy token"
            copiedMessage="Token copied"
            className="btn"
          />
        </div>
        <p className="warn-text">
          Anyone with this token can read and replay every request in this inbox. Paste it only into
          the prompt from the first command.
          {!tokenPersisted &&
            ' This browser could not save it, so copy it before you close the tab.'}
        </p>
      </section>

      <section className="sheet-section ruled" aria-label="Forget this inbox">
        {!confirming ? (
          <div>
            <button
              type="button"
              className="btn btn-md"
              onClick={() => {
                setConfirming(true);
              }}
            >
              Forget this inbox in this browser…
            </button>
          </div>
        ) : (
          <div className="confirm" role="alertdialog" aria-labelledby={`${ids.token}-forget`}>
            <p id={`${ids.token}-forget`}>
              <strong>Forget this inbox in this browser?</strong> The inbox keeps working, but
              you’ll need its link with the token to open it again.
            </p>
            <div className="button-row">
              <button type="button" className="btn btn-md btn-danger" onClick={onForget}>
                Forget inbox
              </button>
              <button
                type="button"
                className="btn btn-md"
                onClick={() => {
                  setConfirming(false);
                }}
              >
                Keep it
              </button>
            </div>
          </div>
        )}
      </section>
    </Sheet>
  );
}
