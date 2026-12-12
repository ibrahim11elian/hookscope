import {
  LIMITS,
  type DigestEncoding,
  type HmacAlgorithm,
  type SignatureScheme,
  type VerificationFailureReason,
  type VerifyRequest,
  type VerifyResponse,
} from '@hookscope/shared';
import type { CapturedRequestDetailDto } from '@hookscope/shared';
import { useMutation } from '@tanstack/react-query';
import { useId, useState, type ReactNode } from 'react';

import { api } from '../api/client';
import { signatureHint } from '../lib/rawRequest';
import type { InboxSession } from '../lib/session';
import { CopyButton } from './CopyButton';
import { Icon } from './Icons';
import { Notice } from './Notice';

interface Props {
  readonly session: InboxSession;
  readonly request: CapturedRequestDetailDto;
  readonly onResult: (result: VerifyResponse | null) => void;
  readonly onShowHeader: () => void;
}

const SCHEMES: readonly { value: SignatureScheme; label: string }[] = [
  { value: 'stripe', label: 'Stripe' },
  { value: 'github', label: 'GitHub' },
  { value: 'generic', label: 'Generic HMAC' },
];

const PROVIDER: Record<SignatureScheme, string> = {
  stripe: 'Stripe',
  github: 'GitHub',
  generic: 'the sender',
};

interface Form {
  scheme: SignatureScheme;
  secret: string;
  stripeTolerance: string;
  githubAlgorithm: 'sha256' | 'sha1';
  headerName: string;
  algorithm: HmacAlgorithm;
  encoding: DigestEncoding;
  prefix: string;
  payloadTemplate: string;
  timestampHeaderName: string;
  toleranceSeconds: string;
}

const INITIAL: Form = {
  scheme: 'stripe',
  secret: '',
  stripeTolerance: '',
  githubAlgorithm: 'sha256',
  headerName: 'x-signature',
  algorithm: 'sha256',
  encoding: 'hex',
  prefix: '',
  payloadTemplate: '{body}',
  timestampHeaderName: '',
  toleranceSeconds: '',
};

const REASONS: Record<VerificationFailureReason, { title: string; causes: readonly string[] }> = {
  HEADER_MISSING: {
    title: 'Signature header missing',
    causes: [
      'The provider is not the one selected above, so a different header was expected.',
      'For a generic HMAC, the header name is misspelled. The Headers tab lists what arrived.',
    ],
  },
  HEADER_MALFORMED: {
    title: 'Signature header malformed',
    causes: [
      'The header is present but not in the format this provider uses.',
      'For a generic HMAC, the prefix (such as sha256=) does not match what was sent.',
    ],
  },
  TIMESTAMP_MISSING: {
    title: 'Timestamp missing',
    causes: ['This scheme signs a timestamp, and the request does not carry one where expected.'],
  },
  TIMESTAMP_OUT_OF_TOLERANCE: {
    title: 'Timestamp outside the tolerance',
    causes: [
      'The request arrived longer after it was signed than the tolerance allows: the sender retried an old event, or something held it in transit.',
      'The sender’s clock is far off. Raise the tolerance (up to 86400 seconds) to confirm the digest anyway.',
    ],
  },
  DIGEST_MISMATCH: {
    title: 'Digest does not match',
    causes: [
      'The secret belongs to a different endpoint, or to test mode instead of live.',
      'Your framework parsed and re-serialized the body before verifying. Verify the raw bytes.',
      'For a generic HMAC, the algorithm, encoding or payload template differs from the sender’s.',
    ],
  },
  UNSUPPORTED_ALGORITHM: {
    title: 'Unsupported algorithm',
    causes: [
      'The signature uses an algorithm this scheme does not allow. Choose the one the provider documents.',
    ],
  },
};

/** Diagnostic keys the verifiers report, in reading order, with plain labels. */
const DIAGNOSTIC_LABELS: readonly (readonly [string, string])[] = [
  ['header', 'Header'],
  ['algorithm', 'Algorithm'],
  ['encoding', 'Encoding'],
  ['signatureCount', 'Signatures sent'],
  ['timestamp', 'Timestamp'],
  ['timestampSkewSeconds', 'Signed before arrival'],
  ['toleranceSeconds', 'Tolerance'],
  ['signedPayloadPreview', 'Signed payload'],
  ['expectedPrefix', 'Expected prefix'],
  ['payloadTemplate', 'Payload template'],
  ['bodyBytes', 'Body bytes'],
  ['providedSignature', 'Sender sent'],
  ['computedDigest', 'We computed'],
  ['digestMatches', 'Digests match'],
];

function humanize(key: string): string {
  const words = key.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function diagnosticRows(
  diagnostics: Record<string, string>,
): (readonly [string, string, string])[] {
  const known = new Set(DIAGNOSTIC_LABELS.map(([key]) => key));
  const rows: (readonly [string, string, string])[] = [];
  for (const [key, label] of DIAGNOSTIC_LABELS) {
    const value = diagnostics[key];
    if (value === undefined) continue;
    const shown =
      key === 'timestampSkewSeconds' || key === 'toleranceSeconds' ? `${value} s` : value;
    rows.push([key, label, shown]);
  }
  for (const [key, value] of Object.entries(diagnostics)) {
    if (!known.has(key)) rows.push([key, humanize(key), value]);
  }
  return rows;
}

function parseTolerance(value: string): number | undefined | string {
  if (value.trim() === '') return undefined;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 0 || number > 86_400) {
    return 'Enter whole seconds between 0 and 86400, or leave it empty.';
  }
  return number;
}

type FieldErrors = Partial<Record<keyof Form, string>>;
type Built =
  | { readonly ok: true; readonly input: VerifyRequest }
  | { readonly ok: false; readonly errors: FieldErrors };

const valid = (input: VerifyRequest): Built => ({ ok: true, input });

/** Builds the request body, or returns field errors to show inline. */
function buildRequest(form: Form): Built {
  const errors: FieldErrors = {};
  if (form.secret === '') errors.secret = 'Enter the signing secret.';
  if (form.secret.length > LIMITS.signingSecretMaxLength) {
    errors.secret = `Secrets can be at most ${String(LIMITS.signingSecretMaxLength)} characters.`;
  }
  const tolerance = parseTolerance(
    form.scheme === 'stripe' ? form.stripeTolerance : form.toleranceSeconds,
  );
  if (form.scheme === 'stripe' && typeof tolerance === 'string') errors.stripeTolerance = tolerance;
  if (form.scheme === 'generic') {
    if (typeof tolerance === 'string') errors.toleranceSeconds = tolerance;
    if (form.headerName.trim() === '') {
      errors.headerName = 'Enter the header that carries the signature.';
    }
    if (form.payloadTemplate === '') errors.payloadTemplate = 'Enter a template, usually {body}.';
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };

  const toleranceSeconds = typeof tolerance === 'number' ? { toleranceSeconds: tolerance } : {};
  if (form.scheme === 'stripe') {
    return valid({ scheme: 'stripe', secret: form.secret, ...toleranceSeconds });
  }
  if (form.scheme === 'github') {
    return valid({ scheme: 'github', secret: form.secret, algorithm: form.githubAlgorithm });
  }
  return valid({
    scheme: 'generic',
    secret: form.secret,
    options: {
      headerName: form.headerName.trim(),
      algorithm: form.algorithm,
      encoding: form.encoding,
      payloadTemplate: form.payloadTemplate,
      ...(form.prefix !== '' ? { prefix: form.prefix } : {}),
      ...(form.timestampHeaderName.trim() !== ''
        ? { timestampHeaderName: form.timestampHeaderName.trim() }
        : {}),
      ...toleranceSeconds,
    },
  });
}

export function SignaturePanel({ session, request, onResult, onShowHeader }: Props) {
  const detected = signatureHint(request.headers);
  const [form, setForm] = useState<Form>(() => ({
    ...INITIAL,
    scheme: detected?.scheme ?? 'stripe',
    githubAlgorithm: detected?.header === 'x-hub-signature' ? 'sha1' : 'sha256',
  }));
  const [showSecret, setShowSecret] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const id = useId();
  const verify = useMutation({
    mutationFn: (input: VerifyRequest) => api.verify(request.id, session.token, input),
    onSuccess: onResult,
  });

  // Any edit makes a shown result stale, so it is cleared rather than left to mislead.
  const update = <K extends keyof Form>(key: K, value: Form[K]): void => {
    setForm((current) => ({ ...current, [key]: value }));
    setErrors((current) => ({ ...current, [key]: undefined }));
    if (verify.data !== undefined) onResult(null);
    verify.reset();
  };

  const field = (
    key: keyof Form,
    label: ReactNode,
    control: (props: {
      id: string;
      'aria-invalid': boolean;
      'aria-describedby': string | undefined;
    }) => ReactNode,
    hint?: ReactNode,
    className?: string,
  ) => {
    const error = errors[key];
    const helpId = `${id}-${key}-help`;
    return (
      <div className={`field${className === undefined ? '' : ` ${className}`}`}>
        <label htmlFor={`${id}-${key}`}>{label}</label>
        {control({
          id: `${id}-${key}`,
          'aria-invalid': error !== undefined,
          'aria-describedby': error !== undefined || hint !== undefined ? helpId : undefined,
        })}
        {(error ?? hint) !== undefined && (
          <p id={helpId} className={error === undefined ? 'hint' : 'field-error'}>
            {error ?? hint}
          </p>
        )}
      </div>
    );
  };

  const text = (key: keyof Form, placeholder?: string) => (props: object) => (
    <input
      {...props}
      className="input mono"
      autoComplete="off"
      spellCheck={false}
      value={form[key]}
      placeholder={placeholder}
      onChange={(event) => {
        update(key, event.target.value);
      }}
    />
  );

  const optional = <span className="optional">(optional)</span>;
  const detectedHere = detected !== null && detected.scheme === form.scheme;

  return (
    <div className="sig-layout">
      <form
        className="sig-form"
        noValidate
        aria-label="Check the signature"
        onSubmit={(event) => {
          event.preventDefault();
          const built = buildRequest(form);
          if (!built.ok) {
            setErrors(built.errors);
            return;
          }
          verify.mutate(built.input);
        }}
      >
        <fieldset className="field">
          <legend>Provider</legend>
          <div className="segmented">
            {SCHEMES.map((scheme) => (
              <button
                key={scheme.value}
                type="button"
                aria-pressed={form.scheme === scheme.value}
                onClick={() => {
                  update('scheme', scheme.value);
                }}
              >
                {scheme.label}
              </button>
            ))}
          </div>
          {detectedHere && (
            <span className="hint">
              Detected from the <code>{detected.header}</code> header.
            </span>
          )}
        </fieldset>

        <div className="sig-row">
          {field(
            'secret',
            form.scheme === 'stripe' ? 'Endpoint signing secret' : 'Signing secret',
            (props) => (
              <div className="input-group" data-invalid={props['aria-invalid']}>
                <input
                  {...props}
                  type={showSecret ? 'text' : 'password'}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={form.scheme === 'stripe' ? 'whsec_…' : ''}
                  value={form.secret}
                  onChange={(event) => {
                    update('secret', event.target.value);
                  }}
                />
                <button
                  type="button"
                  className="btn btn-icon"
                  aria-pressed={showSecret}
                  aria-label={showSecret ? 'Hide secret' : 'Show secret'}
                  onClick={() => {
                    setShowSecret((value) => !value);
                  }}
                >
                  <Icon name={showSecret ? 'eyeOff' : 'eye'} />
                </button>
              </div>
            ),
            'Checked on the server and never stored or logged.',
            'grow',
          )}

          {form.scheme === 'stripe' &&
            field(
              'stripeTolerance',
              'Tolerance',
              (props) => (
                <div className="inline-unit">
                  <input
                    {...props}
                    className="input mono"
                    inputMode="numeric"
                    autoComplete="off"
                    placeholder="300"
                    value={form.stripeTolerance}
                    onChange={(event) => {
                      update('stripeTolerance', event.target.value);
                    }}
                  />
                  s
                </div>
              ),
              'Stripe uses 300.',
            )}
        </div>

        {form.scheme === 'github' &&
          field('githubAlgorithm', 'Signature header', (props) => (
            <select
              {...props}
              className="input"
              value={form.githubAlgorithm}
              onChange={(event) => {
                update('githubAlgorithm', event.target.value as 'sha256' | 'sha1');
              }}
            >
              <option value="sha256">X-Hub-Signature-256 (SHA-256)</option>
              <option value="sha1">X-Hub-Signature (SHA-1, legacy)</option>
            </select>
          ))}

        {form.scheme === 'generic' && (
          <div className="grid">
            {field('headerName', 'Signature header', text('headerName'), undefined, 'wide')}
            {field('algorithm', 'Algorithm', (props) => (
              <select
                {...props}
                className="input"
                value={form.algorithm}
                onChange={(event) => {
                  update('algorithm', event.target.value as HmacAlgorithm);
                }}
              >
                <option value="sha256">SHA-256</option>
                <option value="sha512">SHA-512</option>
                <option value="sha1">SHA-1</option>
              </select>
            ))}
            {field('encoding', 'Digest encoding', (props) => (
              <select
                {...props}
                className="input"
                value={form.encoding}
                onChange={(event) => {
                  update('encoding', event.target.value as DigestEncoding);
                }}
              >
                <option value="hex">Hex</option>
                <option value="base64">Base64</option>
              </select>
            ))}
            {field(
              'payloadTemplate',
              'Signed payload',
              text('payloadTemplate'),
              <>
                Use <code>{'{body}'}</code> and, if signed, <code>{'{timestamp}'}</code>.
              </>,
              'wide',
            )}
            {field(
              'prefix',
              <>Prefix {optional}</>,
              text('prefix', 'sha256='),
              'Removed before comparing.',
            )}
            {field(
              'timestampHeaderName',
              <>Timestamp header {optional}</>,
              text('timestampHeaderName', 'x-timestamp'),
            )}
            {field('toleranceSeconds', <>Tolerance, seconds {optional}</>, (props) => (
              <input
                {...props}
                className="input mono"
                inputMode="numeric"
                autoComplete="off"
                value={form.toleranceSeconds}
                onChange={(event) => {
                  update('toleranceSeconds', event.target.value);
                }}
              />
            ))}
          </div>
        )}

        <div className="sig-submit">
          <button type="submit" className="btn btn-primary" disabled={verify.isPending}>
            {verify.isPending && <span className="spinner" aria-hidden="true" />}
            {verify.isPending ? 'Checking…' : 'Check signature'}
          </button>
        </div>
      </form>

      <div aria-live="polite">
        {verify.data !== undefined ? (
          <VerifyResult result={verify.data} onShowHeader={onShowHeader} />
        ) : verify.error !== null ? (
          <Notice title="The signature could not be checked" error={verify.error}>
            <p>Your inputs are unchanged. Correct them or try again.</p>
          </Notice>
        ) : (
          <p className="sig-explain">
            Hookscope checks the signature header, an HMAC over the exact bytes it stored (so
            whitespace and key order count) and, when the provider signs one, the timestamp. A
            failure names which part failed and the usual causes.
          </p>
        )}
      </div>
    </div>
  );
}

function VerifyResult({
  result,
  onShowHeader,
}: {
  readonly result: VerifyResponse;
  readonly onShowHeader: () => void;
}) {
  const rows = diagnosticRows(result.diagnostics);
  const reason = result.valid ? null : REASONS[result.reason];
  const summary = result.valid
    ? `The HMAC computed from the stored body and your secret matches the one ${PROVIDER[result.scheme]} sent.`
    : result.message;
  const copy = [
    result.valid ? 'Signature valid' : `${reason?.title ?? 'Signature invalid'} (${result.reason})`,
    summary,
    ...rows.map(([, label, value]) => `${label}: ${value}`),
  ].join('\n');

  return (
    <section className={`result ${result.valid ? 'is-ok' : 'is-bad'}`}>
      <div className="result-head">
        <h3>
          <Icon name={result.valid ? 'pass' : 'fail'} />
          {result.valid ? 'Signature valid' : (reason?.title ?? 'Signature invalid')}
        </h3>
        <p>{summary}</p>
      </div>
      {rows.length > 0 && (
        <dl className="diag">
          {rows.map(([key, label, value]) => (
            <div key={key}>
              <dt>{label}</dt>
              <dd
                className={
                  key === 'computedDigest' && !result.valid
                    ? 'is-bad'
                    : key === 'digestMatches'
                      ? value === 'true'
                        ? 'is-ok'
                        : 'is-bad'
                      : undefined
                }
              >
                {value}
              </dd>
            </div>
          ))}
        </dl>
      )}
      <div className="result-foot">
        {reason !== null && (
          <>
            <h4>Usual causes</h4>
            <ul>
              {reason.causes.map((cause) => (
                <li key={cause}>{cause}</li>
              ))}
            </ul>
          </>
        )}
        <div className="button-row">
          <button type="button" className="btn btn-md" onClick={onShowHeader}>
            Show the headers
          </button>
          <CopyButton
            value={copy}
            label="Copy diagnostics"
            copiedMessage="Diagnostics copied"
            className="btn btn-md"
          />
        </div>
      </div>
    </section>
  );
}
