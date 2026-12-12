import { LIMITS } from '@hookscope/shared';
import { useMutation } from '@tanstack/react-query';
import { useId, useState } from 'react';

import { api } from '../api/client';
import { Brand, ThemeToggle } from '../components/AppHeader';
import { Icon } from '../components/Icons';
import { InboxesSheet } from '../components/InboxesSheet';
import { Notice } from '../components/Notice';
import { inboxPath, navigate } from '../lib/navigation';
import { rememberToken } from '../lib/tokenStore';

export function LandingPage() {
  const [inboxesOpen, setInboxesOpen] = useState(false);

  return (
    <div className="lp">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <div className="band">
        <nav className="lp-nav max" aria-label="Main">
          <Brand />
          <a className="l" href="#how">
            How it works
          </a>
          <a className="l" href="#agent">
            Agent CLI
          </a>
          <a className="l" href="#self">
            Self-host
          </a>
          <button
            type="button"
            className="btn btn-md"
            aria-haspopup="dialog"
            onClick={() => {
              setInboxesOpen(true);
            }}
          >
            Your inboxes
          </button>
          <ThemeToggle />
        </nav>
      </div>

      <main id="main">
        <div className="band">
          <div className="max">
            <header className="lp-hero">
              <h1>Follow one webhook all the way to localhost.</h1>
              <div>
                <p>
                  Capture the exact request a provider sends, see why its signature fails, and
                  replay it to your machine through an agent that only dials out. No account;
                  inboxes expire after 24 hours.
                </p>
                <CreateInbox />
              </div>
            </header>
            <Sequence />
            <SequenceSteps />
          </div>
        </div>

        <section className="band lp-sec" aria-labelledby="how">
          <div className="max">
            <h2 id="how">Three stops, one request</h2>
            <p className="lede">
              Each view below is a piece of the real app, holding a synthetic Stripe event.
            </p>
            <CapturedRow />
            <CheckedRow />
            <ReplayedRow />
          </div>
        </section>

        <section className="band lp-sec" aria-labelledby="self">
          <div className="max lp-self">
            <div>
              <h2 id="self">Run the whole thing yourself</h2>
              <p className="lede">
                The API, database, web app and agent live in one repository. One command starts them
                on your machine.
              </p>
            </div>
            <div>
              <div className="frag term-frag">
                <div className="fh">From a checkout of the repository</div>
                <pre>
                  <span className="d">$</span> docker compose up --build
                </pre>
              </div>
              <dl className="facts">
                <div>
                  <dt>
                    <b>MIT licensed</b>
                  </dt>
                  <dd>Use and change it freely</dd>
                </div>
                <div>
                  <dt>
                    <b>Express and PostgreSQL</b>
                  </dt>
                  <dd>Live updates over Server-Sent Events</dd>
                </div>
                <div>
                  <dt>
                    <b>React web app</b>
                  </dt>
                  <dd>The inbox shown on this page</dd>
                </div>
                <div>
                  <dt>
                    <b>Outbound-only agent</b>
                  </dt>
                  <dd>Replays reach localhost without a tunnel</dd>
                </div>
              </dl>
            </div>
          </div>
        </section>

        <section className="band lp-sec" aria-labelledby="go">
          <div className="max lp-close">
            <h2 id="go">Point your next webhook here.</h2>
            <div className="create-wrap">
              <CreateInbox />
            </div>
          </div>
        </section>
      </main>

      <div className="band">
        <footer className="lp-foot max">
          <span>Hookscope · MIT licensed</span>
          <span className="sp" />
          <a href={`${api.root}/api/v1/openapi.json`}>API reference (OpenAPI)</a>
          <a href="#agent">Agent CLI</a>
        </footer>
      </div>

      {inboxesOpen && (
        <InboxesSheet
          onClose={() => {
            setInboxesOpen(false);
          }}
        />
      )}
    </div>
  );
}

/**
 * Creates an inbox and opens it. The token is kept in this tab and, when the browser allows it, in
 * localStorage; the empty inbox explains how to keep it either way.
 */
function CreateInbox() {
  const [name, setName] = useState('');
  const id = useId();
  const create = useMutation({
    mutationFn: () => api.createInbox(name.trim() || undefined),
    onSuccess: (response) => {
      rememberToken(response.inbox.id, response.token);
      navigate(inboxPath(response.inbox.id));
    },
  });

  return (
    <>
      <form
        className="create"
        aria-label="Create an inbox"
        onSubmit={(event) => {
          event.preventDefault();
          create.mutate();
        }}
      >
        <label className="visually-hidden" htmlFor={id}>
          Inbox name (optional)
        </label>
        <input
          id={id}
          value={name}
          maxLength={LIMITS.inboxNameMaxLength}
          autoComplete="off"
          placeholder="Inbox name (optional)"
          onChange={(event) => {
            setName(event.target.value);
            create.reset();
          }}
        />
        <button type="submit" className="btn btn-primary" disabled={create.isPending}>
          {create.isPending && <span className="spinner" aria-hidden="true" />}
          {create.isPending ? 'Creating…' : 'Create inbox'}
        </button>
      </form>
      {create.error !== null && (
        <div className="create-error">
          <Notice title="The inbox was not created" error={create.error}>
            <p>Your name is kept. Try again.</p>
          </Notice>
        </div>
      )}
    </>
  );
}

/** Desktop: four lanes, one request crossing them. The s1–s6 classes light up in turn. */
function Sequence() {
  return (
    <figure
      className="stage"
      role="img"
      aria-label="Synthetic example. Stripe sends POST /stripe/events to Hookscope. Its signature is flagged: the digest does not match. The agent dials out to Hookscope. Hookscope replays the request through the agent to localhost:3000, which answers 200 OK in 18 milliseconds."
    >
      <div className="lane" style={{ top: '12%' }} />
      <div className="actor" style={{ top: '12%' }}>
        <b>Stripe</b>
        <small>sends the event</small>
      </div>
      <div className="lane hs" style={{ top: '36%' }} />
      <div className="actor hs" style={{ top: '36%' }}>
        <b>Hookscope</b>
        <small>captures, checks</small>
      </div>
      <div className="lane" style={{ top: '66%' }} />
      <div className="actor" style={{ top: '66%' }}>
        <b>
          <i />
          agent
        </b>
        <small>on your machine</small>
      </div>
      <div className="lane" style={{ top: '90%' }} />
      <div className="actor" style={{ top: '90%' }}>
        <b>localhost:3000</b>
        <small>your server</small>
      </div>
      <span className="cap">Synthetic example</span>

      <div className="s1">
        <span className="src" style={{ left: '16%', top: '12%' }} />
        <div className="va" style={{ left: '16%', top: '12%', height: '24%' }} />
        <div className="lab" style={{ left: '17.2%', top: '16%' }}>
          <b>POST</b> /stripe/events · 14:13:51.204
        </div>
      </div>
      <div className="pkt s2">
        <b>POST</b> /stripe/events HTTP/1.1
        <br />
        <span className="k">content-type:</span> application/json
        <br />
        <span className="bad">
          <span className="k">stripe-signature:</span> t=1797078231,v1=9f2c41…
        </span>
        {'{"type":"payment_intent.succeeded"}'}
        <div className="tag s3">
          <Icon name="fail" size={14} />
          Digest does not match
        </div>
      </div>
      <div className="s4">
        <span className="src" style={{ left: '55%', top: '66%', background: 'var(--signal)' }} />
        <div className="va out up" style={{ left: '55%', top: '36%', height: '30%' }} />
        <div className="lab" style={{ left: '56.2%', top: '70%' }}>
          agent dials out
          <br />
          <b>no inbound port</b>
        </div>
      </div>
      <div className="s5">
        <div className="va" style={{ left: '66%', top: '36%', height: '30%' }} />
        <div className="lab" style={{ left: '67.2%', top: '44%' }}>
          <b>Replay #1</b>
          <br />
          14:14:02.880
        </div>
        <div className="ha" style={{ left: '66%', width: '7%', top: '66%' }} />
        <div className="va" style={{ left: '73%', top: '66%', height: '24%' }} />
        <div className="lab" style={{ left: '74.2%', top: '71%' }}>
          <b>POST</b>
          <br />
          /stripe/events
        </div>
      </div>
      <div className="s6">
        <div className="va ok up" style={{ left: '82%', top: '66%', height: '24%' }} />
        <div className="res">
          <b>200 OK</b>
          <span>in 18 ms</span>
        </div>
      </div>
      <span className="travel" aria-hidden="true" />
    </figure>
  );
}

/** Below 1100px the lanes become a timeline; the same story, lit in the same order. */
function SequenceSteps() {
  return (
    <ol className="lp-steps" aria-label="One webhook, step by step (synthetic example)">
      <li className="s1">
        <span className="n" />
        <div>
          <b>Stripe sends it</b>
          <span>POST /stripe/events · 14:13:51.204</span>
        </div>
      </li>
      <li className="s2">
        <span className="n" />
        <div>
          <b>Hookscope keeps every byte</b>
          <span>224-byte body · 9 headers · stored as received</span>
        </div>
      </li>
      <li className="s3">
        <span className="n r" />
        <div>
          <b>Signature flagged</b>
          <span>digest does not match · sent v1=9f2c41…, computed v1=4a7be0…</span>
        </div>
      </li>
      <li className="s4">
        <span className="n o" />
        <div>
          <b>Your agent dials out</b>
          <span>no inbound port, no tunnel</span>
        </div>
      </li>
      <li className="s6">
        <span className="n g" />
        <div>
          <b>Replayed to localhost:3000</b>
          <span>POST /stripe/events · 200 OK · 18 ms</span>
        </div>
      </li>
    </ol>
  );
}

function CapturedRow() {
  return (
    <div className="lp-row">
      <div className="txt">
        <h3>Captured as it was sent</h3>
        <p>
          Any method, any path after your capture URL. Every header is kept and the body keeps its
          exact bytes, binary included. New requests stream in while the page is open.
        </p>
        <ul>
          <li>GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS</li>
          <li>Search by path, body or method</li>
          <li>Copy any request as cURL or raw HTTP</li>
        </ul>
      </div>
      <div className="frag" aria-label="Example: a captured request">
        <div className="fh">
          <span>Captured 14:13:51.204 · from 203.0.113.24</span>
        </div>
        <pre>
          <b>POST</b> /stripe/events HTTP/1.1{'\n'}
          <span className="k">host:</span> hooks.example.dev{'\n'}
          <span className="k">user-agent:</span> Stripe/1.0 (+https://stripe.com/docs/webhooks)
          {'\n'}
          <span className="k">content-type:</span> application/json; charset=utf-8{'\n'}
          <span className="sig">
            <span className="k">stripe-signature:</span> t=1797078231,v1=9f2c41d8e07b5a63c1f2…
          </span>
          {'\n\n'}
          {
            '{"id":"evt_synthetic_001","type":"payment_intent.succeeded",\n "data":{"object":{"id":"pi_synthetic_42","amount":4200}}}'
          }
        </pre>
      </div>
    </div>
  );
}

function CheckedRow() {
  return (
    <div className="lp-row flip">
      <div className="txt">
        <h3>Checked, with the reason</h3>
        <p>
          Paste the signing secret and Hookscope checks the stored bytes the way the provider does.
          A failure names its cause instead of just saying no.
        </p>
        <ul>
          <li>Stripe, GitHub and generic HMAC (SHA-1, SHA-256, SHA-512)</li>
          <li>Header, timestamp and digest checked separately</li>
          <li>Secrets are used for the check and never stored</li>
        </ul>
      </div>
      <div className="frag" aria-label="Example: a failed signature check">
        <div className="verdict">
          <Icon name="fail" />
          <span>
            <b>Digest does not match.</b> Header and timestamp are fine; the secret is wrong or the
            body was re-encoded.
          </span>
        </div>
        <dl className="diag">
          <dt>Header</dt>
          <dd>stripe-signature · 1 v1 signature</dd>
          <dt>Timestamp</dt>
          <dd>signed 12 s before arrival, within 300 s</dd>
          <dt>Stripe sent</dt>
          <dd>v1=9f2c41d8e07b…</dd>
          <dt>We computed</dt>
          <dd className="is-bad">v1=4a7be0193c55…</dd>
        </dl>
      </div>
    </div>
  );
}

function ReplayedRow() {
  return (
    <div className="lp-row" id="agent">
      <div className="txt">
        <h3>Replayed to your machine</h3>
        <p>
          The agent connects out to Hookscope and waits. Press Replay and the same bytes arrive at
          your local server, on the same path. Nothing on your laptop listens to the internet.
        </p>
        <ul>
          <li>Or replay straight to any public URL</li>
          <li>Every attempt keeps its status, timing and response</li>
          <li>Built from the repository; not on npm yet</li>
        </ul>
      </div>
      <div className="frag term-frag" aria-label="Example: the agent in a terminal">
        <div className="fh">Terminal</div>
        <pre>
          <span className="d">$</span> read -rs HOOKSCOPE_TOKEN &amp;&amp; export HOOKSCOPE_TOKEN
          {'\n'}
          <span className="d">$</span> hookscope forward --inbox 1VSyHewKe7 --to
          http://localhost:3000
          {'\n'}
          <span className="d">Forwarding inbox 1VSyHewKe7 to http://localhost:3000/</span>
          {'\n'}
          2026-12-12T14:14:02.880Z POST /stripe/events failed{'\n'}
          <span className="d">{'  '}Local target answered 401. — the agent will keep running.</span>
          {'\n'}
          <span className="g">2026-12-12T14:16:40.112Z POST /stripe/events delivered</span>
        </pre>
        <div className="hist">
          <div>
            <span className="st bad">401</span>
            <span>Replay #1 via agent</span>
            <span className="t">14:14:02</span>
          </div>
          <div>
            <span className="st ok">200</span>
            <span>Replay #2 via agent</span>
            <span className="t">14:16:40</span>
          </div>
        </div>
      </div>
    </div>
  );
}
