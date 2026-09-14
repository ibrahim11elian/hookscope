/**
 * Dependency-free, isomorphic base64url. Written by hand rather than reaching for `Buffer` or
 * `atob` because this module is imported by the browser dashboard, the Node API, and the CLI, and
 * the three have different globals available.
 */

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

const DECODE_TABLE: ReadonlyMap<string, number> = new Map(
  Array.from(ALPHABET, (character, index) => [character, index] as const),
);

function symbolAt(index: number): string {
  const character = ALPHABET[index];
  if (character === undefined) {
    throw new RangeError(`base64url: alphabet index out of range: ${index}`);
  }
  return character;
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let output = '';

  for (let index = 0; index < bytes.length; index += 3) {
    const byte0 = bytes[index] ?? 0;
    const byte1 = bytes[index + 1];
    const byte2 = bytes[index + 2];

    output += symbolAt(byte0 >> 2);
    output += symbolAt(((byte0 & 0b0000_0011) << 4) | ((byte1 ?? 0) >> 4));

    if (byte1 === undefined) break;
    output += symbolAt(((byte1 & 0b0000_1111) << 2) | ((byte2 ?? 0) >> 6));

    if (byte2 === undefined) break;
    output += symbolAt(byte2 & 0b0011_1111);
  }

  return output;
}

export function base64UrlToBytes(value: string): Uint8Array {
  const bytes: number[] = [];
  let accumulator = 0;
  let bitCount = 0;

  for (const character of value) {
    const sextet = DECODE_TABLE.get(character);
    if (sextet === undefined) {
      throw new SyntaxError(`base64url: invalid character: ${JSON.stringify(character)}`);
    }

    accumulator = (accumulator << 6) | sextet;
    bitCount += 6;

    if (bitCount >= 8) {
      bitCount -= 8;
      bytes.push((accumulator >> bitCount) & 0xff);
    }
  }

  return Uint8Array.from(bytes);
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true });

export function stringToBase64Url(value: string): string {
  return bytesToBase64Url(textEncoder.encode(value));
}

export function base64UrlToString(value: string): string {
  return textDecoder.decode(base64UrlToBytes(value));
}
