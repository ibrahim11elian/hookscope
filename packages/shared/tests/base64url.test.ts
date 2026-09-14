import { describe, expect, it } from 'vitest';

import {
  base64UrlToBytes,
  base64UrlToString,
  bytesToBase64Url,
  stringToBase64Url,
} from '../src/base64url.js';

describe('base64url', () => {
  it.each([
    ['', ''],
    ['f', 'Zg'],
    ['fo', 'Zm8'],
    ['foo', 'Zm9v'],
    ['foob', 'Zm9vYg'],
    ['fooba', 'Zm9vYmE'],
    ['foobar', 'Zm9vYmFy'],
  ])('encodes %o without padding', (input, expected) => {
    expect(stringToBase64Url(input)).toBe(expected);
  });

  it('uses the URL-safe alphabet rather than + and /', () => {
    // 0xFB 0xFF encodes to "+/8" in standard base64.
    const encoded = bytesToBase64Url(Uint8Array.from([0xfb, 0xff]));
    expect(encoded).not.toContain('+');
    expect(encoded).not.toContain('/');
    expect(encoded).toBe('-_8');
  });

  it('round-trips arbitrary bytes', () => {
    const bytes = Uint8Array.from({ length: 256 }, (_value, index) => index);
    expect(base64UrlToBytes(bytesToBase64Url(bytes))).toEqual(bytes);
  });

  it('round-trips multi-byte UTF-8', () => {
    const value = 'webhook ✅ 署名 🎯';
    expect(base64UrlToString(stringToBase64Url(value))).toBe(value);
  });

  it('rejects characters outside the alphabet', () => {
    expect(() => base64UrlToBytes('Zm9v*')).toThrow(SyntaxError);
    expect(() => base64UrlToBytes('Zm9v=')).toThrow(SyntaxError);
  });

  it('rejects byte sequences that are not valid UTF-8 when decoding to string', () => {
    const invalidUtf8 = bytesToBase64Url(Uint8Array.from([0xff, 0xfe]));
    expect(() => base64UrlToString(invalidUtf8)).toThrow(TypeError);
  });
});
