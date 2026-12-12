import type { CapturedRequestDetailDto } from '@hookscope/shared';

/** Header names that carry a provider signature, in the order they are checked. */
export const SIGNATURE_HEADERS = [
  { header: 'stripe-signature', scheme: 'stripe', provider: 'Stripe' },
  { header: 'x-hub-signature-256', scheme: 'github', provider: 'GitHub' },
  { header: 'x-hub-signature', scheme: 'github', provider: 'GitHub' },
] as const;

export type SignatureHint = (typeof SIGNATURE_HEADERS)[number];

export function signatureHint(headers: CapturedRequestDetailDto['headers']): SignatureHint | null {
  return SIGNATURE_HEADERS.find((entry) => headers[entry.header] !== undefined) ?? null;
}

export function headerValues(value: string | readonly string[]): readonly string[] {
  return typeof value === 'string' ? [value] : value;
}

/** The path with its query string, as it appeared on the request line. */
export function requestTarget(request: CapturedRequestDetailDto): string {
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(request.query)) {
    for (const item of headerValues(value)) search.append(name, item);
  }
  const query = search.toString();
  return `${request.path === '' ? '/' : request.path}${query === '' ? '' : `?${query}`}`;
}

export interface RawLine {
  readonly name: string;
  readonly value: string;
}

/** Headers as one line per value, the way they travel on the wire. */
export function headerLines(request: CapturedRequestDetailDto): readonly RawLine[] {
  return Object.entries(request.headers).flatMap(([name, value]) =>
    headerValues(value).map((item) => ({ name, value: item })),
  );
}

/** The body as text: UTF-8 as received, or Base64 for bytes that are not valid UTF-8. */
export function bodyText(request: CapturedRequestDetailDto): string {
  const { body } = request;
  if (body.encoding === 'utf8') return body.text;
  if (body.encoding === 'base64') return body.base64;
  return '';
}

/** The whole request as HTTP/1.1 text, for "Copy raw". */
export function rawRequestText(request: CapturedRequestDetailDto): string {
  const lines = [`${request.method} ${requestTarget(request)} HTTP/1.1`];
  for (const line of headerLines(request)) lines.push(`${line.name}: ${line.value}`);
  return `${lines.join('\r\n')}\r\n\r\n${bodyText(request)}`;
}
