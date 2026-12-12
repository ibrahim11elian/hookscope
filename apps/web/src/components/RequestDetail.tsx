import type {
  AgentSessionDto,
  CapturedRequestDetailDto,
  ReplayAttemptDto,
  VerifyResponse,
} from '@hookscope/shared';
import {
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type Ref,
  type RefObject,
} from 'react';

import { useReplayAttempts } from '../hooks/useReplayAttempts';
import { copyText } from '../lib/clipboard';
import { curlCommand } from '../lib/curl';
import {
  formatAgo,
  formatBytes,
  formatDateTime,
  formatTimeMs,
  plural,
  useNow,
} from '../lib/format';
import { highlightJson } from '../lib/highlight';
import {
  bodyText,
  headerLines,
  headerValues,
  rawRequestText,
  requestTarget,
  signatureHint,
} from '../lib/rawRequest';
import type { InboxSession } from '../lib/session';
import { CopyButton } from './CopyButton';
import { DeliveryRail, type ReplayHandle } from './DeliveryRail';
import { Icon } from './Icons';
import { attemptRoute, attemptTitle, attemptTone } from './replayText';
import { SignaturePanel } from './SignaturePanel';

/** Keyboard shortcuts the request list forwards to the open request. */
export interface RequestActions {
  readonly replay: () => void;
  readonly copyCurl: () => void;
}

interface Props {
  readonly session: InboxSession;
  readonly request: CapturedRequestDetailDto;
  readonly captureUrl: string | null;
  readonly agent: AgentSessionDto | null | undefined;
  readonly headingRef: RefObject<HTMLHeadingElement | null>;
  readonly actionsRef: Ref<RequestActions>;
  readonly onConnectAgent: () => void;
  /** Whether the Delivery panel is expanded; it stays mounted either way so R still replays. */
  readonly deliveryOpen: boolean;
  /** Absent where the panel cannot collapse (phones). */
  readonly onToggleDelivery: (() => void) | undefined;
}

const TABS = ['raw', 'body', 'headers', 'signature', 'replays'] as const;
type Tab = (typeof TABS)[number];
const TAB_LABELS: Record<Tab, string> = {
  raw: 'Raw',
  body: 'Body',
  headers: 'Headers',
  signature: 'Signature',
  replays: 'Replays',
};

export function RequestDetail(props: Props) {
  const { session, request, captureUrl, agent, headingRef, actionsRef, onConnectAgent } = props;
  const { deliveryOpen, onToggleDelivery } = props;
  const [tab, setTab] = useState<Tab>('raw');
  const [justQueued, setJustQueued] = useState<ReplayAttemptDto | null>(null);
  const [verified, setVerified] = useState<VerifyResponse | null>(null);
  const tabRefs = useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({});
  const replayRef = useRef<ReplayHandle>(null);
  const baseId = useId();
  const now = useNow(5_000);
  const attempts = useReplayAttempts(session, request.id, request.replays, justQueued);
  const hint = signatureHint(request.headers);
  const headers = headerLines(request);

  const curl = useMemo(() => {
    if (captureUrl === null) return null;
    try {
      return curlCommand(request, captureUrl);
    } catch {
      return null;
    }
  }, [request, captureUrl]);

  useImperativeHandle(actionsRef, () => ({
    replay: () => replayRef.current?.replay(),
    copyCurl: () => {
      if (curl !== null) void copyText(curl);
    },
  }));

  const selectTab = (next: Tab, focus: boolean): void => {
    setTab(next);
    if (focus) tabRefs.current[next]?.focus();
  };

  const onTabKey = (event: KeyboardEvent<HTMLButtonElement>): void => {
    const index = TABS.indexOf(tab);
    const moves: Record<string, number> = {
      ArrowRight: (index + 1) % TABS.length,
      ArrowLeft: (index - 1 + TABS.length) % TABS.length,
      Home: 0,
      End: TABS.length - 1,
    };
    const next = moves[event.key];
    const target = next === undefined ? undefined : TABS[next];
    if (target === undefined) return;
    event.preventDefault();
    selectTab(target, true);
  };

  const counts: Partial<Record<Tab, number>> = {
    headers: headers.length,
    ...(attempts.length > 0 ? { replays: attempts.length } : {}),
  };

  const panel = (name: Tab) => ({
    role: 'tabpanel' as const,
    id: `${baseId}-panel-${name}`,
    'aria-labelledby': `${baseId}-tab-${name}`,
    hidden: tab !== name,
  });

  return (
    <article
      className="request-detail"
      data-delivery={deliveryOpen ? 'open' : 'closed'}
      aria-labelledby={`${baseId}-heading`}
    >
      <div className="request-main">
        <header className="request-head">
          <h2 id={`${baseId}-heading`} ref={headingRef} tabIndex={-1} className="request-line">
            <b>{request.method}</b> {requestTarget(request)} <span className="proto">HTTP/1.1</span>
          </h2>
          <p className="request-meta">
            <span title={formatDateTime(request.receivedAt)}>
              Received {formatTimeMs(request.receivedAt)} ({formatAgo(request.receivedAt, now)})
            </span>
            {' · '}
            {request.bodySize === 0 ? 'no body' : `${formatBytes(request.bodySize)} body`}
            {' · '}from {request.sourceIp}
            {hint !== null && (
              <>
                {' · '}
                {hint.provider} signature header present,{' '}
                <button
                  type="button"
                  className="link-button"
                  onClick={() => {
                    selectTab('signature', true);
                  }}
                >
                  {verified === null
                    ? 'not checked yet'
                    : verified.valid
                      ? 'checked: valid'
                      : 'checked: does not verify'}
                </button>
              </>
            )}
          </p>
        </header>

        <div className="tabs" role="tablist" aria-label="Request views">
          {TABS.map((name) => (
            <button
              key={name}
              ref={(element) => {
                tabRefs.current[name] = element;
              }}
              type="button"
              role="tab"
              id={`${baseId}-tab-${name}`}
              aria-controls={`${baseId}-panel-${name}`}
              aria-selected={tab === name}
              tabIndex={tab === name ? 0 : -1}
              className="tab"
              onClick={() => {
                selectTab(name, false);
              }}
              onKeyDown={onTabKey}
            >
              {TAB_LABELS[name]}
              {counts[name] !== undefined && <span className="count">{counts[name]}</span>}
            </button>
          ))}
        </div>

        {/* Panels stay mounted so form input survives switching tabs. */}
        <section {...panel('raw')}>
          <RawView request={request} curl={curl} signatureHeader={hint?.header ?? null} />
        </section>
        <section {...panel('body')}>
          <BodyView request={request} />
        </section>
        <section {...panel('headers')}>
          <HeadersView request={request} signatureHeader={hint?.header ?? null} />
        </section>
        <section {...panel('signature')}>
          <SignaturePanel
            session={session}
            request={request}
            onResult={setVerified}
            onShowHeader={() => {
              selectTab('headers', true);
            }}
          />
        </section>
        <section {...panel('replays')}>
          <ReplaysView attempts={attempts.map((tracked) => tracked.attempt)} />
        </section>
      </div>

      <DeliveryRail
        open={deliveryOpen}
        onToggle={onToggleDelivery}
        session={session}
        request={request}
        attempts={attempts}
        agent={agent}
        onQueued={setJustQueued}
        onConnectAgent={onConnectAgent}
        handleRef={replayRef}
      />
    </article>
  );
}

function RawView({
  request,
  curl,
  signatureHeader,
}: {
  readonly request: CapturedRequestDetailDto;
  readonly curl: string | null;
  readonly signatureHeader: string | null;
}) {
  const lines = headerLines(request);
  const body = bodyText(request);
  return (
    <div className="box">
      <div className="box-head">
        <span>
          As captured · {plural(lines.length, 'header', 'headers')} ·{' '}
          {request.bodySize === 0 ? 'no body' : `${formatBytes(request.bodySize)} body`}
        </span>
        <span className="spacer" />
        {curl !== null && (
          <CopyButton
            value={curl}
            label="Copy as cURL"
            copiedMessage="cURL copied"
            className="btn btn-sm"
          />
        )}
        <CopyButton
          value={rawRequestText(request)}
          label="Copy raw"
          copiedMessage="Raw request copied"
          className="btn btn-sm"
        />
      </div>
      {request.body.encoding === 'base64' && (
        <p className="box-note">
          <Icon name="alert" size={14} />
          The body is not valid UTF-8 text, so it is shown as Base64.
        </p>
      )}
      <pre className="code" tabIndex={0} aria-label="Raw request">
        <b>{request.method}</b> {requestTarget(request)} HTTP/1.1{'\n'}
        {lines.map((line, index) => (
          <span key={index} className={line.name === signatureHeader ? 'sig' : undefined}>
            <span className="k">{line.name}:</span> {line.value}
            {'\n'}
          </span>
        ))}
        {body !== '' && `\n${body}`}
      </pre>
    </div>
  );
}

function prettyJson(text: string): string | null {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return null;
  }
}

function BodyView({ request }: { readonly request: CapturedRequestDetailDto }) {
  const { body } = request;
  const pretty = body.encoding === 'utf8' && body.json.valid ? prettyJson(body.text) : null;
  const [view, setView] = useState<'pretty' | 'raw'>('pretty');
  const [wrap, setWrap] = useState(true);

  if (body.encoding === 'empty') {
    return (
      <div className="box">
        <p className="empty-note">This {request.method} request arrived without a body.</p>
      </div>
    );
  }

  const raw = bodyText(request);
  const showPretty = pretty !== null && view === 'pretty';
  const text = showPretty ? pretty : raw;
  const lineCount = text.split('\n').length;
  const kind = body.encoding === 'base64' ? 'Binary, as Base64' : pretty !== null ? 'JSON' : 'Text';

  return (
    <div className="box">
      <div className="box-head">
        {pretty !== null && (
          <div className="segmented sm" role="group" aria-label="Body view">
            {(['pretty', 'raw'] as const).map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={view === value}
                onClick={() => {
                  setView(value);
                }}
              >
                {value === 'pretty' ? 'Formatted' : 'As received'}
              </button>
            ))}
          </div>
        )}
        <span>
          {kind} · {plural(lineCount, 'line', 'lines')} · {formatBytes(body.size)}
        </span>
        <span className="spacer" />
        <button
          type="button"
          className="btn btn-sm"
          aria-pressed={wrap}
          onClick={() => {
            setWrap((value) => !value);
          }}
        >
          {wrap && <Icon name="check" size={12} />}
          Wrap lines
        </button>
        <CopyButton
          value={text}
          label="Copy body"
          copiedMessage="Body copied"
          className="btn btn-sm"
        />
      </div>
      {body.encoding === 'utf8' &&
        !body.json.valid &&
        request.contentType?.includes('json') === true && (
          <p className="box-note">
            <Icon name="alert" size={14} />
            Sent as JSON but does not parse: {body.json.error}. Shown exactly as received.
          </p>
        )}
      <div className="code-numbered">
        <div className="code-gutter" aria-hidden="true">
          {Array.from({ length: lineCount }, (_, index) => index + 1).join('\n')}
        </div>
        <pre className={`code${wrap ? '' : ' no-wrap'}`} tabIndex={0} aria-label="Request body">
          {showPretty ? highlightJson(text) : text}
        </pre>
      </div>
    </div>
  );
}

function HeadersView({
  request,
  signatureHeader,
}: {
  readonly request: CapturedRequestDetailDto;
  readonly signatureHeader: string | null;
}) {
  const headers = Object.entries(request.headers);
  const query = Object.entries(request.query);
  return (
    <div className="stack">
      <div className="box">
        <div className="box-head">
          <span>{plural(headers.length, 'header', 'headers')}</span>
          <span className="spacer" />
          <CopyButton
            value={JSON.stringify(request.headers, null, 2)}
            label="Copy as JSON"
            copiedMessage="Headers copied"
            className="btn btn-sm"
          />
        </div>
        <table className="kv">
          <caption className="visually-hidden">Request headers</caption>
          <tbody>
            {headers.map(([name, value]) => (
              <tr key={name} className={name === signatureHeader ? 'is-signature' : undefined}>
                <th scope="row">{name}</th>
                <td>{headerValues(value).join(', ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {query.length > 0 && (
        <div className="box">
          <div className="box-head">
            <span>{plural(query.length, 'query parameter', 'query parameters')}</span>
          </div>
          <table className="kv">
            <caption className="visually-hidden">Query parameters</caption>
            <tbody>
              {query.map(([name, value]) => (
                <tr key={name}>
                  <th scope="row">{name}</th>
                  <td>{headerValues(value).join(', ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function ReplaysView({ attempts }: { readonly attempts: readonly ReplayAttemptDto[] }) {
  if (attempts.length === 0) {
    return (
      <div className="box">
        <p className="empty-note">
          Not replayed yet. Use Replay in the Delivery panel; every attempt is listed here with its
          response.
        </p>
      </div>
    );
  }
  return (
    <div className="box">
      <table className="kv">
        <caption className="visually-hidden">Replay attempts, newest first</caption>
        <tbody>
          {attempts.map((attempt, index) => (
            <tr key={attempt.id}>
              <th scope="row">
                #{attempts.length - index} · {formatTimeMs(attempt.createdAt)}
              </th>
              <td className="attempt">
                <span className={`outcome is-${attemptTone(attempt)}`}>
                  {attemptTitle(attempt)}
                </span>{' '}
                <span className="route">{attemptRoute(attempt)}</span>
                <span className="url">{attempt.target}</span>
                {attempt.errorMessage !== null && <span>{attempt.errorMessage}</span>}
                {attempt.responseBody !== null && attempt.responseBody !== '' && (
                  <details>
                    <summary>Response body</summary>
                    <pre className="code">{attempt.responseBody}</pre>
                  </details>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
