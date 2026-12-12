import type { CapturedRequestDetailDto } from '@hookscope/shared';

import { shellQuote } from './agentCommand';

/** Headers that describe the original hop, not the request; curl sets its own. */
const SKIPPED = new Set([
  'host',
  'content-length',
  'connection',
  'accept-encoding',
  'transfer-encoding',
  'keep-alive',
  'upgrade',
  'via',
  'forwarded',
  'x-real-ip',
]);

function skipHeader(name: string): boolean {
  const lower = name.toLowerCase();
  return SKIPPED.has(lower) || lower.startsWith('x-forwarded-');
}

function values(value: string | readonly string[]): readonly string[] {
  return typeof value === 'string' ? [value] : value;
}

/**
 * A curl command that sends the captured request to `baseUrl` + its path and query, with its
 * headers and text body. Binary bodies are left out and say so, rather than being mangled.
 */
export function curlCommand(request: CapturedRequestDetailDto, baseUrl: string): string {
  const url = new URL(baseUrl.replace(/\/+$/, '') + request.path);
  for (const [name, value] of Object.entries(request.query)) {
    for (const item of values(value)) url.searchParams.append(name, item);
  }
  const lines = [`curl -X ${request.method} ${shellQuote(url.toString())}`];
  for (const [name, value] of Object.entries(request.headers)) {
    if (skipHeader(name)) continue;
    for (const item of values(value)) lines.push(`  -H ${shellQuote(`${name}: ${item}`)}`);
  }
  if (request.body.encoding === 'utf8') {
    lines.push(`  --data-raw ${shellQuote(request.body.text)}`);
  } else if (request.body.encoding === 'base64') {
    lines.push('  # Binary body omitted; it is shown as Base64 in Hookscope.');
  }
  return lines.join(' \\\n');
}
