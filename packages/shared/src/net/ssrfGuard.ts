import { lookup as dnsLookup } from 'node:dns/promises';

import { AppError, ERROR_CODES } from '../errors.js';
import { classifyIpAddress, type IpClassification } from './ip.js';

export interface ResolvedAddress {
  readonly address: string;
  readonly family: number;
}

export type DnsLookup = (hostname: string) => Promise<readonly ResolvedAddress[]>;

const ALLOWED_PROTOCOLS = new Set(['http:', 'https:']);

export interface SsrfGuardOptions {
  /**
   * Development escape hatch. Off by default; when on, private and loopback targets are permitted so
   * a developer running the stack locally can replay to their own machine without the agent.
   */
  readonly allowPrivateTargets?: boolean;
  /** When set, only these destination ports are permitted. */
  readonly allowedPorts?: readonly number[];
  /** Injected for tests, so the guard can be exercised without real DNS. */
  readonly lookup?: DnsLookup;
}

export interface ValidatedTarget {
  readonly url: URL;
  readonly hostname: string;
  readonly port: number;
  /**
   * The one address the connection must be opened to. Pinning closes the DNS-rebinding window: a
   * name that resolved to a public address during validation could resolve to 127.0.0.1 by the time
   * the HTTP client dials it, unless the client is told exactly where to connect.
   */
  readonly address: string;
  readonly family: 4 | 6;
  readonly classification: IpClassification;
  /** Every address the name resolved to, for logging and diagnostics. */
  readonly resolvedAddresses: readonly string[];
}

const defaultLookup: DnsLookup = async (hostname) => {
  const results = await dnsLookup(hostname, { all: true, verbatim: true });
  return results.map((result) => ({ address: result.address, family: result.family }));
};

function defaultPortFor(protocol: string): number {
  return protocol === 'https:' ? 443 : 80;
}

/**
 * Validates a replay target and resolves it to a single pinned address.
 *
 * A "send this stored request to a URL of your choosing" endpoint is a server-side request forgery
 * primitive by construction, so the checks run in this order:
 *
 *  1. parse, and require an absolute http/https URL;
 *  2. reject embedded credentials, which are a common way to disguise the real host;
 *  3. enforce the port policy;
 *  4. resolve the hostname and classify **every** answer — one bad address blocks the target, since
 *     an attacker controls which answer a round-robin resolver hands out;
 *  5. return one address for the caller to pin the socket to.
 *
 * Reaching a private address is not impossible in Hookscope, it is simply not the *server's* job:
 * that is what the CLI agent exists for.
 */
export async function validateReplayTarget(
  rawUrl: string,
  options?: SsrfGuardOptions,
): Promise<ValidatedTarget> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw AppError.validationFailed('Replay target must be an absolute URL.', [
      { path: 'targetUrl', message: 'Could not be parsed as a URL.' },
    ]);
  }

  if (!ALLOWED_PROTOCOLS.has(url.protocol)) {
    throw AppError.validationFailed('Replay target must use http or https.', [
      { path: 'targetUrl', message: `Unsupported protocol "${url.protocol}".` },
    ]);
  }

  if (url.username.length > 0 || url.password.length > 0) {
    throw AppError.validationFailed('Replay target must not embed credentials.', [
      { path: 'targetUrl', message: 'Remove the user:password@ portion of the URL.' },
    ]);
  }

  const hostname =
    url.hostname.startsWith('[') && url.hostname.endsWith(']')
      ? url.hostname.slice(1, -1)
      : url.hostname;

  if (hostname.length === 0) {
    throw AppError.validationFailed('Replay target must include a host.', [
      { path: 'targetUrl', message: 'Host is empty.' },
    ]);
  }

  const port = url.port === '' ? defaultPortFor(url.protocol) : Number.parseInt(url.port, 10);
  const allowedPorts = options?.allowedPorts;
  if (allowedPorts !== undefined && !allowedPorts.includes(port)) {
    throw AppError.targetBlocked(
      `Port ${String(port)} is not in the allowed set (${allowedPorts.join(', ')}).`,
    );
  }

  const lookup = options?.lookup ?? defaultLookup;

  let resolved: readonly ResolvedAddress[];
  try {
    resolved = await lookup(hostname);
  } catch (cause) {
    // The DNS error itself is kept as the cause for the log stream; the caller only needs to know
    // the host is unusable.
    throw new AppError(ERROR_CODES.TARGET_BLOCKED, 400, `Could not resolve "${hostname}".`, {
      cause,
    });
  }

  if (resolved.length === 0) {
    throw AppError.targetBlocked(`"${hostname}" did not resolve to any address.`);
  }

  const allowPrivate = options?.allowPrivateTargets ?? false;
  const resolvedAddresses = resolved.map((entry) => entry.address);
  let pinned: { address: string; classification: IpClassification } | undefined;

  for (const entry of resolved) {
    const classification = classifyIpAddress(entry.address);

    if (classification === null) {
      throw AppError.targetBlocked(
        `"${hostname}" resolved to "${entry.address}", which is not a usable IP address.`,
      );
    }

    if (classification.blocked && !allowPrivate) {
      const embedded =
        classification.embeddedIpv4 !== undefined
          ? ` (embedded ${classification.embeddedIpv4})`
          : '';
      throw AppError.targetBlocked(
        `"${hostname}" resolves to ${entry.address}${embedded}, which is in the ${classification.category} range. Replaying to internal addresses is refused; use the Hookscope agent to deliver to your own machine.`,
      );
    }

    pinned ??= { address: entry.address, classification };
  }

  if (pinned === undefined) {
    throw AppError.targetBlocked(`"${hostname}" did not resolve to a usable address.`);
  }

  return {
    url,
    hostname,
    port,
    address: pinned.address,
    family: pinned.classification.family,
    classification: pinned.classification,
    resolvedAddresses,
  };
}
