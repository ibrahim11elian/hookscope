import { AppError } from '../errors.js';
import type { HeaderLookup } from './types.js';

const encoder = new TextEncoder();

export function concatBytes(...parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const output = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }
  return output;
}

export function encodeText(value: string): Uint8Array {
  return encoder.encode(value);
}

/**
 * Reads a header case-insensitively. A repeated header is not something any supported provider
 * sends for a signature, so the first value wins rather than joining, which would produce a
 * payload no provider ever signed.
 */
export function readHeader(headers: HeaderLookup, name: string): string | undefined {
  const value = headers[name.toLowerCase()];
  if (value === undefined) return undefined;
  if (typeof value === 'string') return value;
  return value[0];
}

const PLACEHOLDER_PATTERN = /\{(\w+)\}/g;

export const TEMPLATE_PLACEHOLDERS = ['body', 'timestamp'] as const;

export function templateUsesTimestamp(template: string): boolean {
  return template.includes('{timestamp}');
}

/**
 * Builds the signed payload for the generic scheme by substituting `{body}` and `{timestamp}` into
 * a template. Substitution happens at the byte level so a binary body is spliced in unchanged
 * rather than being mangled by a UTF-8 round trip.
 */
export function buildTemplatedPayload(
  template: string,
  values: { readonly body: Uint8Array; readonly timestamp?: string },
): Uint8Array {
  const parts: Uint8Array[] = [];
  let lastIndex = 0;

  for (const match of template.matchAll(PLACEHOLDER_PATTERN)) {
    const placeholder = match[1];
    const start = match.index;

    parts.push(encodeText(template.slice(lastIndex, start)));

    if (placeholder === 'body') {
      parts.push(values.body);
    } else if (placeholder === 'timestamp') {
      if (values.timestamp === undefined) {
        throw AppError.validationFailed(
          'payloadTemplate references {timestamp} but no timestamp was resolved.',
          [{ path: 'options.timestampHeaderName', message: 'Required by the payload template.' }],
        );
      }
      parts.push(encodeText(values.timestamp));
    } else {
      throw AppError.validationFailed(
        `Unknown placeholder {${placeholder ?? ''}} in payloadTemplate.`,
        [
          {
            path: 'options.payloadTemplate',
            message: `Supported placeholders: ${TEMPLATE_PLACEHOLDERS.map((name) => `{${name}}`).join(', ')}.`,
          },
        ],
      );
    }

    lastIndex = start + match[0].length;
  }

  parts.push(encodeText(template.slice(lastIndex)));
  return concatBytes(...parts);
}

/** A short, printable window onto the signed payload. The single most useful diagnostic there is. */
export function previewPayload(payload: Uint8Array, maxChars = 80): string {
  const text = new TextDecoder('utf-8', { fatal: false }).decode(payload.slice(0, maxChars * 4));
  return text.length > maxChars ? `${text.slice(0, maxChars)}…` : text;
}
