/**
 * Strict IP parsing and range classification.
 *
 * This is the core of the SSRF guard, so it is deliberately paranoid. Lenient parsers are the usual
 * bypass: `010.0.0.1`, `2130706433`, and `0x7f.0.0.1` all mean 127.0.0.1 to `inet_aton` but look
 * like ordinary strings to a naive check. The parser below accepts only canonical forms; anything
 * else is reported as unparseable, and the guard then resolves it through DNS and classifies
 * whatever the resolver actually returns — so a non-canonical spelling cannot smuggle a private
 * address past the check.
 */

export type IpCategory =
  | 'public'
  | 'unspecified'
  | 'loopback'
  | 'private'
  | 'link-local'
  | 'cgnat'
  | 'multicast'
  | 'broadcast'
  | 'documentation'
  | 'benchmarking'
  | 'reserved'
  | 'unique-local'
  | 'translation';

export interface IpClassification {
  readonly family: 4 | 6;
  readonly category: IpCategory;
  /** True when the address must not be dialled by the server. */
  readonly blocked: boolean;
  /**
   * For an IPv4-mapped or NAT64 IPv6 address, the embedded IPv4 that was actually classified.
   * `::ffff:127.0.0.1` is loopback, and missing that is a textbook bypass.
   */
  readonly embeddedIpv4?: string;
}

const DECIMAL_OCTET = /^(0|[1-9]\d{0,2})$/;
const HEX_GROUP = /^[0-9a-fA-F]{1,4}$/;

/** Accepts only four dot-separated decimal octets with no leading zeros. */
export function parseIpv4(value: string): Uint8Array | null {
  const parts = value.split('.');
  if (parts.length !== 4) return null;

  const bytes = new Uint8Array(4);
  for (let index = 0; index < 4; index += 1) {
    const part = parts[index];
    if (part === undefined || !DECIMAL_OCTET.test(part)) return null;

    const octet = Number.parseInt(part, 10);
    if (octet > 255) return null;
    bytes[index] = octet;
  }

  return bytes;
}

function groupsToBytes(groups: readonly number[]): Uint8Array {
  const bytes = new Uint8Array(16);
  groups.forEach((group, index) => {
    bytes[index * 2] = (group >> 8) & 0xff;
    bytes[index * 2 + 1] = group & 0xff;
  });
  return bytes;
}

function parseGroups(parts: readonly string[], allowTrailingIpv4: boolean): number[] | null {
  const groups: number[] = [];

  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index];
    if (part === undefined || part.length === 0) return null;

    const isLast = index === parts.length - 1;

    if (part.includes('.')) {
      if (!isLast || !allowTrailingIpv4) return null;
      const embedded = parseIpv4(part);
      if (embedded === null) return null;
      const [a, b, c, d] = embedded;
      if (a === undefined || b === undefined || c === undefined || d === undefined) return null;
      groups.push((a << 8) | b, (c << 8) | d);
      continue;
    }

    if (!HEX_GROUP.test(part)) return null;
    groups.push(Number.parseInt(part, 16));
  }

  return groups;
}

/**
 * Parses an IPv6 address, including `::` compression and a trailing embedded IPv4. A scope/zone
 * identifier (`fe80::1%eth0`) is rejected: a scoped address is meaningless as a replay target.
 */
export function parseIpv6(value: string): Uint8Array | null {
  if (value.includes('%') || value.length === 0) return null;

  const compressionIndex = value.indexOf('::');
  // More than one `::` makes the expansion ambiguous.
  if (compressionIndex !== -1 && value.includes('::', compressionIndex + 1)) return null;

  if (compressionIndex === -1) {
    if (value.startsWith(':') || value.endsWith(':')) return null;
    const groups = parseGroups(value.split(':'), true);
    return groups !== null && groups.length === 8 ? groupsToBytes(groups) : null;
  }

  const head = value.slice(0, compressionIndex);
  const tail = value.slice(compressionIndex + 2);

  if (head.endsWith(':') || tail.startsWith(':')) return null;

  const tailParts = tail.length > 0 ? tail.split(':') : [];
  const headParts = head.length > 0 ? head.split(':') : [];

  const headGroups = parseGroups(headParts, tailParts.length === 0);
  const tailGroups = parseGroups(tailParts, true);
  if (headGroups === null || tailGroups === null) return null;

  const explicit = headGroups.length + tailGroups.length;
  // `::` must stand for at least one all-zero group.
  if (explicit >= 8) return null;

  const filled = [...headGroups, ...Array.from({ length: 8 - explicit }, () => 0), ...tailGroups];
  return groupsToBytes(filled);
}

interface Range {
  readonly prefix: Uint8Array;
  readonly bits: number;
  readonly category: IpCategory;
  readonly blocked: boolean;
}

function v4Range(cidr: string, category: IpCategory, blocked = true): Range {
  const [address, bits] = cidr.split('/');
  const prefix = address === undefined ? null : parseIpv4(address);
  if (prefix === null || bits === undefined) {
    throw new Error(`Invalid IPv4 range literal: ${cidr}`);
  }
  return { prefix, bits: Number.parseInt(bits, 10), category, blocked };
}

function v6Range(cidr: string, category: IpCategory, blocked = true): Range {
  const [address, bits] = cidr.split('/');
  const prefix = address === undefined ? null : parseIpv6(address);
  if (prefix === null || bits === undefined) {
    throw new Error(`Invalid IPv6 range literal: ${cidr}`);
  }
  return { prefix, bits: Number.parseInt(bits, 10), category, blocked };
}

/**
 * Every IPv4 range that is not globally reachable, per the IANA special-purpose registry. Ordered
 * most-specific first where ranges nest.
 */
const IPV4_RANGES: readonly Range[] = [
  v4Range('0.0.0.0/8', 'unspecified'),
  v4Range('10.0.0.0/8', 'private'),
  v4Range('100.64.0.0/10', 'cgnat'),
  v4Range('127.0.0.0/8', 'loopback'),
  // 169.254.169.254 lives here: the cloud instance metadata endpoint, the single most valuable
  // SSRF target there is.
  v4Range('169.254.0.0/16', 'link-local'),
  v4Range('172.16.0.0/12', 'private'),
  v4Range('192.0.0.0/24', 'reserved'),
  v4Range('192.0.2.0/24', 'documentation'),
  v4Range('192.88.99.0/24', 'reserved'),
  v4Range('192.168.0.0/16', 'private'),
  v4Range('198.18.0.0/15', 'benchmarking'),
  v4Range('198.51.100.0/24', 'documentation'),
  v4Range('203.0.113.0/24', 'documentation'),
  v4Range('224.0.0.0/4', 'multicast'),
  // The broadcast address sits inside 240.0.0.0/4, so it must be tested first to keep its own label.
  v4Range('255.255.255.255/32', 'broadcast'),
  v4Range('240.0.0.0/4', 'reserved'),
];

const IPV6_RANGES: readonly Range[] = [
  v6Range('::/128', 'unspecified'),
  v6Range('::1/128', 'loopback'),
  v6Range('100::/64', 'reserved'),
  v6Range('2001::/32', 'translation'), // Teredo tunnels to arbitrary IPv4.
  v6Range('2001:db8::/32', 'documentation'),
  v6Range('2002::/16', 'translation'), // 6to4.
  v6Range('fc00::/7', 'unique-local'),
  v6Range('fe80::/10', 'link-local'),
  v6Range('ff00::/8', 'multicast'),
];

/** IPv6 prefixes that wrap an IPv4 address, which must be unwrapped and classified as IPv4. */
const IPV4_EMBEDDING_RANGES: readonly { readonly range: Range; readonly offset: number }[] = [
  { range: v6Range('::ffff:0:0/96', 'translation'), offset: 12 },
  { range: v6Range('64:ff9b::/96', 'translation'), offset: 12 }, // NAT64.
];

function withinPrefix(address: Uint8Array, prefix: Uint8Array, bits: number): boolean {
  const fullBytes = bits >>> 3;

  for (let index = 0; index < fullBytes; index += 1) {
    if (address[index] !== prefix[index]) return false;
  }

  const remainingBits = bits & 7;
  if (remainingBits === 0) return true;

  const mask = (0xff << (8 - remainingBits)) & 0xff;
  return ((address[fullBytes] ?? 0) & mask) === ((prefix[fullBytes] ?? 0) & mask);
}

function formatIpv4(bytes: Uint8Array): string {
  return Array.from(bytes.slice(0, 4), (byte) => String(byte)).join('.');
}

function classifyIpv4Bytes(bytes: Uint8Array): IpClassification {
  for (const range of IPV4_RANGES) {
    if (withinPrefix(bytes, range.prefix, range.bits)) {
      return { family: 4, category: range.category, blocked: range.blocked };
    }
  }
  return { family: 4, category: 'public', blocked: false };
}

/**
 * Classifies a canonical IP literal. Returns `null` when the value is not a canonical IPv4 or IPv6
 * address — callers must treat that as "resolve it and classify the result", never as "allow".
 */
export function classifyIpAddress(address: string): IpClassification | null {
  const trimmed = address.startsWith('[') && address.endsWith(']') ? address.slice(1, -1) : address;

  const ipv4 = parseIpv4(trimmed);
  if (ipv4 !== null) return classifyIpv4Bytes(ipv4);

  const ipv6 = parseIpv6(trimmed);
  if (ipv6 === null) return null;

  for (const { range, offset } of IPV4_EMBEDDING_RANGES) {
    if (!withinPrefix(ipv6, range.prefix, range.bits)) continue;

    const embedded = ipv6.slice(offset, offset + 4);
    const inner = classifyIpv4Bytes(embedded);
    return {
      family: 6,
      category: inner.blocked ? inner.category : range.category,
      // An IPv4-mapped or NAT64 address is a way to reach IPv4 space through an IPv6 literal, so it
      // is refused outright rather than allowed when the embedded address happens to be public.
      blocked: true,
      embeddedIpv4: formatIpv4(embedded),
    };
  }

  for (const range of IPV6_RANGES) {
    if (withinPrefix(ipv6, range.prefix, range.bits)) {
      return { family: 6, category: range.category, blocked: range.blocked };
    }
  }

  return { family: 6, category: 'public', blocked: false };
}
