import type { ReactNode } from 'react';

/**
 * Colours already-formatted JSON text. A single regular-expression pass over the text: strings
 * (object keys when followed by a colon), numbers, literals and punctuation. Anything it does not
 * recognise is emitted unchanged, so the output always reads exactly like the input.
 */
const TOKEN =
  /("(?:\\.|[^"\\])*")(\s*:)?|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|\b(true|false|null)\b|([{}[\],])/g;

export function highlightJson(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let key = 0;
  for (const match of text.matchAll(TOKEN)) {
    const index = match.index;
    if (index > last) out.push(text.slice(last, index));
    const [whole, string, colon, number, literal, punct] = match;
    if (string !== undefined) {
      out.push(
        <span key={key++} className={colon === undefined ? 'tok-string' : 'tok-key'}>
          {string}
        </span>,
      );
      if (colon !== undefined)
        out.push(
          <span key={key++} className="tok-punct">
            {colon}
          </span>,
        );
    } else if (number !== undefined) {
      out.push(
        <span key={key++} className="tok-number">
          {number}
        </span>,
      );
    } else if (literal !== undefined) {
      out.push(
        <span key={key++} className="tok-literal">
          {literal}
        </span>,
      );
    } else if (punct !== undefined) {
      out.push(
        <span key={key++} className="tok-punct">
          {punct}
        </span>,
      );
    } else {
      out.push(whole);
    }
    last = index + whole.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
