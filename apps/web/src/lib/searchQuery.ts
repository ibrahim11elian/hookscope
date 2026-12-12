import { CAPTURE_METHODS, type CaptureMethod } from '@hookscope/shared';

export interface ParsedSearch {
  /** Free text matched against path and body. */
  readonly q: string;
  readonly method: CaptureMethod | null;
  /** A `method:` value that is not an HTTP method Hookscope captures. */
  readonly badMethod: string | null;
}

/** Splits `method:PUT orders` into a method filter and free text. */
export function parseSearch(input: string): ParsedSearch {
  let method: CaptureMethod | null = null;
  let badMethod: string | null = null;
  const words: string[] = [];
  for (const word of input.trim().split(/\s+/)) {
    const match = /^method:(\S*)$/i.exec(word);
    if (match === null) {
      if (word !== '') words.push(word);
      continue;
    }
    const value = (match[1] ?? '').toUpperCase();
    if ((CAPTURE_METHODS as readonly string[]).includes(value)) method = value as CaptureMethod;
    else if (value !== '') badMethod = value;
  }
  return { q: words.join(' '), method, badMethod };
}
