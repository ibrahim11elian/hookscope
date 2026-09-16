import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';

import { api } from '../api/client';
import { storeToken } from '../lib/tokenStore';

function openInbox(inboxId: string, token: string): void {
  storeToken(inboxId, token);
  window.location.assign(`/inbox/${encodeURIComponent(inboxId)}`);
}

export function LandingPage() {
  const [name, setName] = useState('');
  const [restoreId, setRestoreId] = useState('');
  const [restoreToken, setRestoreToken] = useState('');
  const create = useMutation({
    mutationFn: () => api.createInbox(name.trim() || undefined),
    onSuccess: ({ inbox, token }) => {
      openInbox(inbox.id, token);
    },
  });

  return (
    <main className="landing-shell">
      <header className="brand-bar">
        <a className="brand" href="/" aria-label="Hookscope home">
          <span className="brand-mark" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          Hookscope
        </a>
        <span className="brand-note">Webhook signal desk</span>
      </header>

      <section className="landing-grid">
        <div className="hero-copy">
          <p className="hero-kicker">The request arrived. See what actually happened.</p>
          <h1>Catch every webhook. Replay the exact signal.</h1>
          <p className="hero-lede">
            A self-hosted inbox for byte-perfect capture, live inspection, signature checks, and
            delivery back to your local handler—without opening a tunnel.
          </p>
          <form
            className="create-form"
            onSubmit={(event) => {
              event.preventDefault();
              create.mutate();
            }}
          >
            <label htmlFor="inbox-name">
              Inbox name <span>optional</span>
            </label>
            <div className="input-action">
              <input
                id="inbox-name"
                value={name}
                maxLength={80}
                onChange={(event) => {
                  setName(event.target.value);
                }}
                placeholder="Payments sandbox"
              />
              <button className="primary-button" disabled={create.isPending} type="submit">
                {create.isPending ? 'Creating…' : 'Create inbox'}
              </button>
            </div>
            {create.error !== null && <p className="form-error">{create.error.message}</p>}
          </form>
        </div>

        <div className="signal-preview" aria-label="Example webhook activity">
          <div className="signal-header">
            <span>Live feed</span>
            <b>Listening</b>
          </div>
          <div className="signal-line" aria-hidden="true">
            <i />
            <i />
            <i />
            <i />
            <i />
            <i />
          </div>
          {[
            ['POST', '/stripe/events', '200', '18ms'],
            ['POST', '/github/push', '200', '11ms'],
            ['PATCH', '/crm/contact', '200', '24ms'],
          ].map(([method, path, status, time], index) => (
            <div
              className="preview-event"
              key={path}
              style={{ '--delay': `${index * 130}ms` } as React.CSSProperties}
            >
              <strong>{method}</strong>
              <span>{path}</span>
              <em>{status}</em>
              <small>{time}</small>
            </div>
          ))}
          <div className="payload-sample">
            <span>{'{'}</span>
            <p>
              <b>"type"</b>: "payment_intent.succeeded",
            </p>
            <p>
              <b>"livemode"</b>: false
            </p>
            <span>{'}'}</span>
          </div>
        </div>
      </section>

      <section className="restore-panel" aria-labelledby="restore-heading">
        <div>
          <h2 id="restore-heading">Return to an inbox</h2>
          <p>Capability tokens stay in this browser. Paste one only when restoring elsewhere.</p>
        </div>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (restoreId.trim() && restoreToken.trim())
              openInbox(restoreId.trim(), restoreToken.trim());
          }}
        >
          <input
            aria-label="Inbox id"
            autoComplete="username"
            value={restoreId}
            onChange={(event) => {
              setRestoreId(event.target.value);
            }}
            placeholder="Inbox id"
            required
          />
          <input
            aria-label="Capability token"
            autoComplete="current-password"
            value={restoreToken}
            onChange={(event) => {
              setRestoreToken(event.target.value);
            }}
            placeholder="Capability token"
            type="password"
            required
          />
          <button className="secondary-button" type="submit">
            Open inbox
          </button>
        </form>
      </section>
    </main>
  );
}
