import { describe, expect, it } from 'vitest';

import { buildForwardHeaders } from '../src/headerPolicy.js';

describe('buildForwardHeaders', () => {
  it('keeps payload headers and lower-cases their names', () => {
    const result = buildForwardHeaders({
      'Content-Type': 'application/json',
      'Stripe-Signature': 't=1,v1=abc',
      'X-Custom': 'kept',
    });

    expect(result.headers).toEqual({
      'content-type': 'application/json',
      'stripe-signature': 't=1,v1=abc',
      'x-custom': 'kept',
    });
    expect(result.stripped).toEqual([]);
  });

  it.each([
    'connection',
    'keep-alive',
    'proxy-authenticate',
    'proxy-authorization',
    'te',
    'trailer',
    'transfer-encoding',
    'upgrade',
  ])('strips the hop-by-hop header %s', (name) => {
    const result = buildForwardHeaders({ [name]: 'value' });

    expect(result.headers).toEqual({});
    expect(result.stripped).toEqual([{ name, reason: 'hop-by-hop' }]);
  });

  it.each(['host', 'content-length', 'accept-encoding'])(
    'strips %s because the client recomputes it',
    (name) => {
      const result = buildForwardHeaders({ [name]: 'value' });

      expect(result.headers).toEqual({});
      expect(result.stripped).toEqual([{ name, reason: 'recomputed-by-client' }]);
    },
  );

  it('joins a repeated header with a comma per RFC 9110', () => {
    const result = buildForwardHeaders({ 'x-forwarded-for': ['203.0.113.1', '198.51.100.2'] });

    expect(result.headers['x-forwarded-for']).toBe('203.0.113.1, 198.51.100.2');
  });

  it('drops a repeated set-cookie rather than joining it', () => {
    const result = buildForwardHeaders({ 'set-cookie': ['a=1', 'b=2'] });

    expect(result.headers).toEqual({});
    expect(result.stripped).toEqual([{ name: 'set-cookie', reason: 'illegal-value' }]);
  });

  it('rejects a value containing CR or LF, which would inject extra headers', () => {
    const result = buildForwardHeaders({
      'x-evil': 'ok\r\nX-Injected: yes',
      'x-newline': 'ok\nmore',
      'x-nul': 'ok\u0000',
    });

    expect(result.headers).toEqual({});
    expect(result.stripped).toEqual([
      { name: 'x-evil', reason: 'illegal-value' },
      { name: 'x-newline', reason: 'illegal-value' },
      { name: 'x-nul', reason: 'illegal-value' },
    ]);
  });

  it('rejects a name that is not an RFC 9110 token', () => {
    const result = buildForwardHeaders({ 'bad name': 'value', 'bad:name': 'value' });

    expect(result.headers).toEqual({});
    expect(result.stripped).toEqual([
      { name: 'bad name', reason: 'illegal-name' },
      { name: 'bad:name', reason: 'illegal-name' },
    ]);
  });

  it('ignores undefined values', () => {
    const result = buildForwardHeaders({ 'x-absent': undefined, 'x-present': 'yes' });

    expect(result.headers).toEqual({ 'x-present': 'yes' });
    expect(result.stripped).toEqual([]);
  });

  it('honours caller-requested strips', () => {
    const result = buildForwardHeaders(
      { 'x-drop-me': 'value', 'x-keep': 'value' },
      { alsoStrip: ['X-Drop-Me'] },
    );

    expect(result.headers).toEqual({ 'x-keep': 'value' });
    expect(result.stripped).toEqual([{ name: 'x-drop-me', reason: 'caller-requested' }]);
  });

  it('applies overrides after filtering and wins over captured values', () => {
    const result = buildForwardHeaders(
      { 'content-type': 'text/plain', connection: 'close' },
      { overrides: { 'Content-Type': 'application/json', 'X-Hookscope-Replay': 'rep_1' } },
    );

    expect(result.headers).toEqual({
      'content-type': 'application/json',
      'x-hookscope-replay': 'rep_1',
    });
  });

  it('accepts a tab and high-byte characters in values', () => {
    const result = buildForwardHeaders({ 'x-tabbed': 'a\tb', 'x-latin': 'café' });

    expect(result.headers).toEqual({ 'x-tabbed': 'a\tb', 'x-latin': 'café' });
  });
});
