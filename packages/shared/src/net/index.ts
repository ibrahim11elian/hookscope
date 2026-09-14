/**
 * Node-only networking guards. Imported as `@hookscope/shared/net` so `node:dns` never enters the
 * browser dashboard's module graph.
 */

export {
  classifyIpAddress,
  parseIpv4,
  parseIpv6,
  type IpCategory,
  type IpClassification,
} from './ip.js';
export {
  validateReplayTarget,
  type DnsLookup,
  type ResolvedAddress,
  type SsrfGuardOptions,
  type ValidatedTarget,
} from './ssrfGuard.js';
