import { describe, expect, it } from 'vitest';

import { classifyIpAddress, parseIpv4, parseIpv6 } from '../src/net/ip.js';

describe('parseIpv4', () => {
  it('accepts canonical dotted quads', () => {
    expect(Array.from(parseIpv4('0.0.0.0') ?? [])).toEqual([0, 0, 0, 0]);
    expect(Array.from(parseIpv4('192.168.1.255') ?? [])).toEqual([192, 168, 1, 255]);
  });

  it.each([
    ['leading zero (octal in inet_aton)', '010.0.0.1'],
    ['decimal integer form', '2130706433'],
    ['hex form', '0x7f.0.0.1'],
    ['short form', '127.1'],
    ['too many octets', '1.2.3.4.5'],
    ['octet out of range', '256.0.0.1'],
    ['negative octet', '-1.0.0.1'],
    ['empty octet', '1..2.3'],
    ['trailing dot', '1.2.3.4.'],
    ['whitespace', ' 1.2.3.4'],
  ])('rejects %s', (_label, value) => {
    expect(parseIpv4(value)).toBeNull();
  });
});

describe('parseIpv6', () => {
  it('parses a full address', () => {
    const bytes = parseIpv6('2001:0db8:0000:0000:0000:0000:0000:0001');
    expect(bytes).not.toBeNull();
    expect(Array.from(bytes ?? []).slice(0, 4)).toEqual([0x20, 0x01, 0x0d, 0xb8]);
  });

  it('expands compression in every position', () => {
    expect(parseIpv6('::')).not.toBeNull();
    expect(parseIpv6('::1')).not.toBeNull();
    expect(parseIpv6('fe80::')).not.toBeNull();
    expect(parseIpv6('2001:db8::1')).not.toBeNull();
    expect(Array.from(parseIpv6('::1') ?? [])).toEqual([
      0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1,
    ]);
  });

  it('parses a trailing embedded IPv4', () => {
    const bytes = parseIpv6('::ffff:192.168.1.1');
    expect(Array.from(bytes ?? []).slice(10)).toEqual([0xff, 0xff, 192, 168, 1, 1]);
  });

  it.each([
    ['two compressions', '2001::db8::1'],
    ['zone identifier', 'fe80::1%eth0'],
    ['too many groups', '1:2:3:4:5:6:7:8:9'],
    ['too few groups without compression', '1:2:3:4:5:6:7'],
    ['group out of hex range', '1:2:3:4:5:6:7:zzzz'],
    ['oversized group', '1:2:3:4:5:6:7:00000'],
    ['compression standing for zero groups', '1:2:3:4:5:6:7::8'],
    ['embedded IPv4 not at the end', '::192.168.1.1:1'],
    ['non-canonical embedded IPv4', '::ffff:010.0.0.1'],
    ['empty', ''],
    ['leading single colon', ':1:2:3:4:5:6:7:8'],
    ['trailing single colon', '1:2:3:4:5:6:7:8:'],
  ])('rejects %s', (_label, value) => {
    expect(parseIpv6(value)).toBeNull();
  });
});

describe('classifyIpAddress', () => {
  it.each([
    ['8.8.8.8', 'public', false],
    ['93.184.216.34', 'public', false],
    ['0.0.0.0', 'unspecified', true],
    ['10.0.0.1', 'private', true],
    ['172.16.0.1', 'private', true],
    ['172.31.255.255', 'private', true],
    ['192.168.0.1', 'private', true],
    ['127.0.0.1', 'loopback', true],
    ['127.255.255.254', 'loopback', true],
    ['169.254.169.254', 'link-local', true],
    ['100.64.0.1', 'cgnat', true],
    ['192.0.2.1', 'documentation', true],
    ['198.51.100.1', 'documentation', true],
    ['203.0.113.1', 'documentation', true],
    ['198.18.0.1', 'benchmarking', true],
    ['224.0.0.1', 'multicast', true],
    ['240.0.0.1', 'reserved', true],
    ['255.255.255.255', 'broadcast', true],
  ])('classifies %s as %s', (address, category, blocked) => {
    expect(classifyIpAddress(address)).toMatchObject({ family: 4, category, blocked });
  });

  it('does not block addresses just outside a private range', () => {
    // 172.16.0.0/12 ends at 172.31.255.255.
    expect(classifyIpAddress('172.32.0.1')).toMatchObject({ category: 'public', blocked: false });
    // 100.64.0.0/10 ends at 100.127.255.255.
    expect(classifyIpAddress('100.128.0.1')).toMatchObject({ category: 'public', blocked: false });
    expect(classifyIpAddress('11.0.0.1')).toMatchObject({ category: 'public', blocked: false });
  });

  it.each([
    ['::1', 'loopback'],
    ['::', 'unspecified'],
    ['fe80::1', 'link-local'],
    ['fc00::1', 'unique-local'],
    ['fd12:3456::1', 'unique-local'],
    ['ff02::1', 'multicast'],
    ['2001:db8::1', 'documentation'],
    ['2001:0:1234::1', 'translation'],
    ['2002:c000:204::1', 'translation'],
  ])('blocks IPv6 %s as %s', (address, category) => {
    expect(classifyIpAddress(address)).toMatchObject({ family: 6, category, blocked: true });
  });

  it('allows a routable IPv6 address', () => {
    expect(classifyIpAddress('2606:4700:4700::1111')).toMatchObject({
      family: 6,
      category: 'public',
      blocked: false,
    });
  });

  it('unwraps an IPv4-mapped address and reports the embedded loopback', () => {
    expect(classifyIpAddress('::ffff:127.0.0.1')).toMatchObject({
      family: 6,
      category: 'loopback',
      blocked: true,
      embeddedIpv4: '127.0.0.1',
    });
  });

  it('blocks IPv4-mapped addresses even when the embedded address is public', () => {
    // An IPv6 literal wrapping IPv4 is a route into IPv4 space; refusing it outright removes a whole
    // class of parser-confusion bypass rather than trusting the unwrapping to be perfect.
    expect(classifyIpAddress('::ffff:8.8.8.8')).toMatchObject({
      blocked: true,
      embeddedIpv4: '8.8.8.8',
    });
  });

  it('blocks NAT64-embedded addresses', () => {
    expect(classifyIpAddress('64:ff9b::192.168.1.1')).toMatchObject({
      blocked: true,
      embeddedIpv4: '192.168.1.1',
    });
  });

  it('strips brackets from an IPv6 literal', () => {
    expect(classifyIpAddress('[::1]')).toMatchObject({ category: 'loopback', blocked: true });
  });

  it('returns null for anything that is not a canonical address', () => {
    expect(classifyIpAddress('example.com')).toBeNull();
    expect(classifyIpAddress('010.0.0.1')).toBeNull();
    expect(classifyIpAddress('2130706433')).toBeNull();
    expect(classifyIpAddress('')).toBeNull();
  });
});
