/**
 * Decides which captured headers may be copied onto an outbound replay.
 *
 * Pure and dependency-free so the API (server-side replay), the CLI agent (localhost delivery), and
 * the dashboard (showing the user what will be stripped) all apply exactly the same rules.
 */

import { NON_FORWARDABLE_HEADERS } from './constants.js';

/** RFC 9110 token characters. Anything else is not a legal header name. */
const HEADER_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

/**
 * Visible ASCII, plus tab and the obs-text range. Notably excludes CR, LF, and NUL: a captured
 * value containing those would let an attacker who controls the webhook payload inject extra
 * headers into the replay request.
 */
const HEADER_VALUE_PATTERN = /^[\t\u0020-\u007e\u0080-\u00ff]*$/;

const NON_FORWARDABLE = new Set<string>(NON_FORWARDABLE_HEADERS);

export type CapturedHeaders = Readonly<Record<string, string | readonly string[] | undefined>>;

export interface ForwardHeaderOptions {
  /** Additional header names to drop, lower-cased by the caller or not — both work. */
  readonly alsoStrip?: readonly string[];
  /**
   * Headers to set after filtering, e.g. a replay marker so a handler can avoid double-processing.
   * These win over anything captured.
   */
  readonly overrides?: Readonly<Record<string, string>>;
}

export interface ForwardHeaderResult {
  readonly headers: Record<string, string>;
  /** Names that were dropped, with the reason, so the UI can explain the difference. */
  readonly stripped: readonly { readonly name: string; readonly reason: StripReason }[];
}

export type StripReason =
  'hop-by-hop' | 'recomputed-by-client' | 'caller-requested' | 'illegal-name' | 'illegal-value';

/**
 * `content-length`, `host`, and `accept-encoding` are in the non-forwardable set even though they
 * are not hop-by-hop: the HTTP client recomputes them for the new connection, and forwarding the
 * originals would describe the request the provider made rather than the one being sent.
 */
export function buildForwardHeaders(
  captured: CapturedHeaders,
  options?: ForwardHeaderOptions,
): ForwardHeaderResult {
  const alsoStrip = new Set((options?.alsoStrip ?? []).map((name) => name.toLowerCase()));
  const headers: Record<string, string> = {};
  const stripped: { name: string; reason: StripReason }[] = [];

  for (const [rawName, rawValue] of Object.entries(captured)) {
    if (rawValue === undefined) continue;

    const name = rawName.toLowerCase();

    if (!HEADER_NAME_PATTERN.test(name)) {
      stripped.push({ name: rawName, reason: 'illegal-name' });
      continue;
    }

    if (NON_FORWARDABLE.has(name)) {
      stripped.push({
        name,
        reason:
          name === 'content-length' || name === 'host' || name === 'accept-encoding'
            ? 'recomputed-by-client'
            : 'hop-by-hop',
      });
      continue;
    }

    if (alsoStrip.has(name)) {
      stripped.push({ name, reason: 'caller-requested' });
      continue;
    }

    // A repeated header is rejoined with ", " per RFC 9110 §5.3. `set-cookie` is the one header that
    // cannot be combined this way, and it has no meaning on a request, so it is dropped instead.
    const value = typeof rawValue === 'string' ? rawValue : rawValue.join(', ');

    if (name === 'set-cookie' && typeof rawValue !== 'string') {
      stripped.push({ name, reason: 'illegal-value' });
      continue;
    }

    if (!HEADER_VALUE_PATTERN.test(value)) {
      stripped.push({ name, reason: 'illegal-value' });
      continue;
    }

    headers[name] = value;
  }

  for (const [name, value] of Object.entries(options?.overrides ?? {})) {
    headers[name.toLowerCase()] = value;
  }

  return { headers, stripped };
}
