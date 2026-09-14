import { describe, expect, it, vi } from 'vitest';

import { AppError, ERROR_CODES } from '../src/errors.js';
import { validateReplayTarget, type DnsLookup } from '../src/net/ssrfGuard.js';

const publicLookup: DnsLookup = () => Promise.resolve([{ address: '93.184.216.34', family: 4 }]);

const lookupReturning =
  (...addresses: readonly string[]): DnsLookup =>
  () =>
    Promise.resolve(
      addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })),
    );

async function expectRejection(
  promise: Promise<unknown>,
  code: (typeof ERROR_CODES)[keyof typeof ERROR_CODES],
): Promise<AppError> {
  const error = await promise.then(
    () => {
      throw new Error('Expected the target to be rejected.');
    },
    (thrown: unknown) => thrown,
  );

  expect(error).toBeInstanceOf(AppError);
  const appError = error as AppError;
  expect(appError.code).toBe(code);
  expect(appError.httpStatus).toBe(400);
  return appError;
}

describe('validateReplayTarget', () => {
  it('accepts a public https target and pins the resolved address', async () => {
    const target = await validateReplayTarget('https://example.test/webhooks?x=1', {
      lookup: publicLookup,
    });

    expect(target).toMatchObject({
      hostname: 'example.test',
      port: 443,
      address: '93.184.216.34',
      family: 4,
      resolvedAddresses: ['93.184.216.34'],
    });
    expect(target.url.pathname).toBe('/webhooks');
    expect(target.classification.blocked).toBe(false);
  });

  it('defaults the port from the scheme and honours an explicit one', async () => {
    await expect(
      validateReplayTarget('http://example.test/', { lookup: publicLookup }),
    ).resolves.toMatchObject({ port: 80 });

    await expect(
      validateReplayTarget('https://example.test:8443/', { lookup: publicLookup }),
    ).resolves.toMatchObject({ port: 8443 });
  });

  it.each([
    ['not a URL at all', 'nonsense'],
    ['a relative path', '/webhooks'],
    ['file scheme', 'file:///etc/passwd'],
    ['gopher scheme', 'gopher://example.test/'],
    ['ftp scheme', 'ftp://example.test/'],
  ])('rejects %s as a validation failure', async (_label, rawUrl) => {
    await expectRejection(
      validateReplayTarget(rawUrl, { lookup: publicLookup }),
      ERROR_CODES.VALIDATION_FAILED,
    );
  });

  it('rejects embedded credentials, which disguise the real host', async () => {
    await expectRejection(
      validateReplayTarget('https://user:pass@example.test/', { lookup: publicLookup }),
      ERROR_CODES.VALIDATION_FAILED,
    );
  });

  it.each([
    ['loopback', 'http://localhost/hook', '127.0.0.1'],
    ['private', 'http://internal.test/hook', '10.1.2.3'],
    ['link-local metadata', 'http://metadata.test/latest', '169.254.169.254'],
    ['IPv6 loopback', 'http://[::1]/hook', '::1'],
    ['unique-local IPv6', 'http://internal6.test/hook', 'fd00::1'],
    ['IPv4-mapped IPv6', 'http://mapped.test/hook', '::ffff:127.0.0.1'],
  ])('blocks a %s target', async (_label, rawUrl, address) => {
    const error = await expectRejection(
      validateReplayTarget(rawUrl, { lookup: lookupReturning(address) }),
      ERROR_CODES.TARGET_BLOCKED,
    );

    expect(error.message).toContain('Hookscope agent');
  });

  it('blocks the target when any resolved address is internal, not just the first', async () => {
    // A round-robin resolver hands out answers in an order the attacker can influence, so a single
    // bad address has to disqualify the whole name.
    await expectRejection(
      validateReplayTarget('http://split-horizon.test/hook', {
        lookup: lookupReturning('93.184.216.34', '127.0.0.1'),
      }),
      ERROR_CODES.TARGET_BLOCKED,
    );
  });

  it('permits internal targets when the development escape hatch is enabled', async () => {
    await expect(
      validateReplayTarget('http://localhost:3000/webhooks', {
        lookup: lookupReturning('127.0.0.1'),
        allowPrivateTargets: true,
      }),
    ).resolves.toMatchObject({ address: '127.0.0.1', port: 3000 });
  });

  it('blocks a host that does not resolve', async () => {
    const failing: DnsLookup = () => Promise.reject(new Error('ENOTFOUND'));
    const error = await expectRejection(
      validateReplayTarget('https://nope.invalid/hook', { lookup: failing }),
      ERROR_CODES.TARGET_BLOCKED,
    );

    expect(error.cause).toBeInstanceOf(Error);
  });

  it('blocks a host that resolves to nothing', async () => {
    await expectRejection(
      validateReplayTarget('https://empty.test/hook', { lookup: lookupReturning() }),
      ERROR_CODES.TARGET_BLOCKED,
    );
  });

  it('blocks a resolver answer that is not a usable address', async () => {
    await expectRejection(
      validateReplayTarget('https://weird.test/hook', { lookup: lookupReturning('not-an-ip') }),
      ERROR_CODES.TARGET_BLOCKED,
    );
  });

  it('enforces a port allowlist when configured', async () => {
    await expectRejection(
      validateReplayTarget('http://example.test:22/hook', {
        lookup: publicLookup,
        allowedPorts: [80, 443],
      }),
      ERROR_CODES.TARGET_BLOCKED,
    );

    await expect(
      validateReplayTarget('http://example.test/hook', {
        lookup: publicLookup,
        allowedPorts: [80, 443],
      }),
    ).resolves.toMatchObject({ port: 80 });
  });

  it.each([
    ['short form', 'http://127.1/hook'],
    ['decimal integer', 'http://2130706433/hook'],
    ['hex octets', 'http://0x7f.0.0.1/hook'],
    ['octal octets', 'http://0177.0.0.1/hook'],
  ])('blocks the loopback %s spelling', async (_label, rawUrl) => {
    // The WHATWG URL parser normalises inet_aton-style IPv4 spellings to a canonical dotted quad
    // before the guard sees them, so these classic lenient-parser bypasses collapse into an ordinary
    // loopback check. The lookup receives the already-normalised host.
    const lookup = vi.fn(lookupReturning('127.0.0.1'));

    await expectRejection(validateReplayTarget(rawUrl, { lookup }), ERROR_CODES.TARGET_BLOCKED);

    expect(lookup).toHaveBeenCalledWith('127.0.0.1');
  });

  it('uses the real resolver when none is injected', async () => {
    // `localhost` resolves without touching the network, so this exercises the default DNS path
    // hermetically and proves the guard is safe by default rather than only when configured.
    const error = await expectRejection(
      validateReplayTarget('http://localhost:3000/webhooks'),
      ERROR_CODES.TARGET_BLOCKED,
    );

    expect(error.message).toMatch(/loopback|link-local|private/);
  });

  it('sends an unrecognised host spelling to the resolver and classifies the answer', async () => {
    // A name the URL parser cannot interpret as an address is resolved, and whatever comes back is
    // classified — so DNS pointing at an internal address is blocked just the same.
    const lookup = vi.fn(lookupReturning('192.168.1.10'));

    await expectRejection(
      validateReplayTarget('http://router.local/hook', { lookup }),
      ERROR_CODES.TARGET_BLOCKED,
    );

    expect(lookup).toHaveBeenCalledWith('router.local');
  });

  it('strips brackets before resolving an IPv6 literal', async () => {
    const lookup = vi.fn(lookupReturning('2606:4700:4700::1111'));

    await expect(
      validateReplayTarget('https://[2606:4700:4700::1111]/hook', { lookup }),
    ).resolves.toMatchObject({ hostname: '2606:4700:4700::1111', family: 6 });

    expect(lookup).toHaveBeenCalledWith('2606:4700:4700::1111');
  });
});
