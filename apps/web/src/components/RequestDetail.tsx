import { useMutation, useQueryClient } from '@tanstack/react-query';
import type {
  CapturedRequestDetailDto,
  DigestEncoding,
  HmacAlgorithm,
  SignatureScheme,
  VerifyRequest,
} from '@hookscope/shared';
import { useState } from 'react';

import { api } from '../api/client';

interface Props {
  readonly request: CapturedRequestDetailDto;
  readonly token: string;
}

type Tab = 'body' | 'headers' | 'signature' | 'replays';

function bodyText(request: CapturedRequestDetailDto): string {
  const body = request.body;
  if (body.encoding === 'empty') return 'This request has no body.';
  if (body.encoding === 'base64') return body.base64;
  if (body.json.valid) {
    try {
      return JSON.stringify(JSON.parse(body.text), null, 2);
    } catch {
      return body.text;
    }
  }
  return body.text;
}

export function RequestDetail({ request, token }: Props) {
  const [tab, setTab] = useState<Tab>('body');
  const [targetUrl, setTargetUrl] = useState('http://localhost:3000/webhooks');
  const [secret, setSecret] = useState('');
  const [scheme, setScheme] = useState<SignatureScheme>('stripe');
  const [headerName, setHeaderName] = useState('x-signature');
  const [algorithm, setAlgorithm] = useState<HmacAlgorithm>('sha256');
  const [encoding, setEncoding] = useState<DigestEncoding>('hex');
  const [prefix, setPrefix] = useState('');
  const [payloadTemplate, setPayloadTemplate] = useState('{body}');
  const [timestampHeaderName, setTimestampHeaderName] = useState('');
  const [toleranceSeconds, setToleranceSeconds] = useState('');
  const client = useQueryClient();

  const replay = useMutation({
    mutationFn: (mode: 'DIRECT' | 'AGENT') =>
      api.replay(request.id, token, mode === 'DIRECT' ? { mode, targetUrl } : { mode }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['request', request.id] });
    },
  });
  const verify = useMutation({
    mutationFn: () => {
      const input: VerifyRequest =
        scheme === 'generic'
          ? {
              scheme,
              secret,
              options: {
                headerName,
                algorithm,
                encoding,
                payloadTemplate,
                ...(prefix.trim() ? { prefix } : {}),
                ...(timestampHeaderName.trim() ? { timestampHeaderName } : {}),
                ...(toleranceSeconds.trim() ? { toleranceSeconds: Number(toleranceSeconds) } : {}),
              },
            }
          : scheme === 'github'
            ? { scheme, secret, algorithm: 'sha256' }
            : { scheme, secret };
      return api.verify(request.id, token, input);
    },
  });

  return (
    <article className="request-detail">
      <header className="detail-heading">
        <div>
          <span className={`method method-${request.method.toLowerCase()}`}>{request.method}</span>
          <h2 id="request-detail-heading" tabIndex={-1}>
            {request.path}
          </h2>
        </div>
        <dl>
          <div>
            <dt>Received</dt>
            <dd>{new Date(request.receivedAt).toLocaleString()}</dd>
          </div>
          <div>
            <dt>Source</dt>
            <dd>{request.sourceIp}</dd>
          </div>
          <div>
            <dt>Capture</dt>
            <dd>{request.durationMs} ms</dd>
          </div>
          <div>
            <dt>Size</dt>
            <dd>{request.bodySize.toLocaleString()} B</dd>
          </div>
        </dl>
      </header>

      <nav className="detail-tabs" aria-label="Request detail">
        {(['body', 'headers', 'signature', 'replays'] as const).map((name) => (
          <button
            key={name}
            aria-current={tab === name ? 'page' : undefined}
            onClick={() => {
              setTab(name);
            }}
          >
            {name}
          </button>
        ))}
      </nav>

      {tab === 'body' && (
        <section className="tab-panel">
          {request.body.encoding === 'utf8' &&
            !request.body.json.valid &&
            request.contentType?.includes('json') && (
              <p className="inline-warning">JSON parse failed: {request.body.json.error}</p>
            )}
          <pre className="payload-view">{bodyText(request)}</pre>
        </section>
      )}

      {tab === 'headers' && (
        <section className="tab-panel table-wrap">
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Value</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(request.headers).map(([name, value]) => (
                <tr key={name}>
                  <th>{name}</th>
                  <td>{Array.isArray(value) ? value.join(', ') : value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {tab === 'signature' && (
        <section className="tab-panel tool-panel">
          <div className="tool-copy">
            <h3>Check the stored bytes</h3>
            <p>The secret stays in memory and is never saved.</p>
          </div>
          <label>
            Scheme
            <select
              value={scheme}
              onChange={(event) => {
                setScheme(event.target.value as SignatureScheme);
              }}
            >
              <option value="stripe">Stripe</option>
              <option value="github">GitHub</option>
              <option value="generic">Generic HMAC</option>
            </select>
          </label>
          {scheme === 'generic' && (
            <div className="generic-options">
              <label>
                Signature header
                <input
                  value={headerName}
                  onChange={(event) => {
                    setHeaderName(event.target.value);
                  }}
                  required
                />
              </label>
              <label>
                Algorithm
                <select
                  value={algorithm}
                  onChange={(event) => {
                    setAlgorithm(event.target.value as HmacAlgorithm);
                  }}
                >
                  <option value="sha1">SHA-1</option>
                  <option value="sha256">SHA-256</option>
                  <option value="sha512">SHA-512</option>
                </select>
              </label>
              <label>
                Digest encoding
                <select
                  value={encoding}
                  onChange={(event) => {
                    setEncoding(event.target.value as DigestEncoding);
                  }}
                >
                  <option value="hex">Hex</option>
                  <option value="base64">Base64</option>
                </select>
              </label>
              <label>
                Header prefix (optional)
                <input
                  value={prefix}
                  onChange={(event) => {
                    setPrefix(event.target.value);
                  }}
                  placeholder="sha256="
                />
              </label>
              <label>
                Signed payload template
                <input
                  value={payloadTemplate}
                  onChange={(event) => {
                    setPayloadTemplate(event.target.value);
                  }}
                  aria-describedby="payload-template-help"
                  required
                />
              </label>
              <label>
                Timestamp header (optional)
                <input
                  value={timestampHeaderName}
                  onChange={(event) => {
                    setTimestampHeaderName(event.target.value);
                  }}
                  placeholder="x-webhook-timestamp"
                />
              </label>
              <label>
                Timestamp tolerance in seconds (optional)
                <input
                  type="number"
                  min="0"
                  max="86400"
                  value={toleranceSeconds}
                  onChange={(event) => {
                    setToleranceSeconds(event.target.value);
                  }}
                />
              </label>
              <p id="payload-template-help">
                Use {'{body}'} and, if needed, {'{timestamp}'}.
              </p>
            </div>
          )}
          <label>
            Signing secret
            <input
              type="password"
              value={secret}
              onChange={(event) => {
                setSecret(event.target.value);
              }}
            />
          </label>
          <button
            className="primary-button"
            disabled={!secret || verify.isPending}
            onClick={() => {
              verify.mutate();
            }}
          >
            Verify signature
          </button>
          {verify.data !== undefined && (
            <div
              className={`result-banner ${verify.data.valid ? 'is-success' : 'is-failure'}`}
              role="status"
            >
              <strong>{verify.data.valid ? 'Signature valid' : 'Signature invalid'}</strong>
              {!verify.data.valid && <span>{verify.data.message}</span>}
            </div>
          )}
          {verify.error !== null && (
            <p className="form-error" role="alert">
              {verify.error.message}
            </p>
          )}
        </section>
      )}

      {tab === 'replays' && (
        <section className="tab-panel tool-panel">
          <div className="tool-copy">
            <h3>Send it again</h3>
            <p>Direct replay accepts public targets. Use the CLI agent for localhost.</p>
          </div>
          <label>
            Direct target URL
            <input
              value={targetUrl}
              onChange={(event) => {
                setTargetUrl(event.target.value);
              }}
            />
          </label>
          <div className="button-row">
            <button
              className="primary-button"
              disabled={replay.isPending}
              onClick={() => {
                replay.mutate('DIRECT');
              }}
            >
              Replay to URL
            </button>
            <button
              className="secondary-button"
              disabled={replay.isPending}
              onClick={() => {
                replay.mutate('AGENT');
              }}
            >
              Replay through agent
            </button>
          </div>
          {replay.data !== undefined && (
            <div
              className={`result-banner ${replay.data.status === 'SUCCEEDED' ? 'is-success' : replay.data.status === 'PENDING' ? 'is-pending' : 'is-failure'}`}
              role="status"
            >
              <strong>{replay.data.status}</strong>
              <span>
                {replay.data.responseCode ?? replay.data.errorMessage ?? 'Waiting for agent'}
              </span>
            </div>
          )}
          {replay.error !== null && (
            <p className="form-error" role="alert">
              {replay.error.message}
            </p>
          )}
          <div className="replay-history">
            <h3>History</h3>
            {request.replays.length === 0 ? (
              <p>No replay attempts yet.</p>
            ) : (
              request.replays.map((attempt) => (
                <div className="replay-row" key={attempt.id}>
                  <strong>{attempt.mode}</strong>
                  <span>{attempt.target}</span>
                  <em>
                    {attempt.status}
                    {attempt.responseCode !== null ? ` · ${attempt.responseCode}` : ''}
                  </em>
                </div>
              ))
            )}
          </div>
        </section>
      )}
    </article>
  );
}
