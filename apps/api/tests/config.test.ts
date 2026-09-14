import { describe, expect, it } from 'vitest';

import { ConfigError, captureUrlFor, loadConfig } from '../src/config/env.js';

const minimal = { DATABASE_URL: 'postgresql://user:pw@localhost:5432/db' } as const;

describe('loadConfig', () => {
  it('applies documented defaults', () => {
    const config = loadConfig({ ...minimal });

    expect(config).toMatchObject({
      NODE_ENV: 'development',
      PORT: 4000,
      LOG_LEVEL: 'info',
      PUBLIC_BASE_URL: 'http://localhost:4000',
      CORS_ALLOWED_ORIGINS: ['http://localhost:5173'],
      MAX_BODY_BYTES: 1_048_576,
      INBOX_TTL_HOURS: 24,
      INBOX_MAX_REQUESTS: 500,
      REPLAY_TIMEOUT_MS: 10_000,
      ALLOW_PRIVATE_REPLAY_TARGETS: false,
      SSE_HEARTBEAT_MS: 15_000,
      SSE_BACKLOG_LIMIT: 100,
      PRUNE_INTERVAL_MS: 300_000,
    });
  });

  it('requires DATABASE_URL', () => {
    expect(() => loadConfig({})).toThrow(ConfigError);

    try {
      loadConfig({});
    } catch (error) {
      expect((error as ConfigError).issues.join('\n')).toContain('DATABASE_URL');
    }
  });

  it('reports every problem at once instead of one per restart', () => {
    let issues: readonly string[] = [];
    try {
      loadConfig({ ...minimal, PORT: 'not-a-port', LOG_LEVEL: 'chatty', MAX_BODY_BYTES: '10' });
    } catch (error) {
      issues = (error as ConfigError).issues;
    }

    expect(issues).toHaveLength(3);
    expect(issues.join('\n')).toContain('PORT');
    expect(issues.join('\n')).toContain('LOG_LEVEL');
    expect(issues.join('\n')).toContain('MAX_BODY_BYTES');
  });

  it('coerces numeric strings', () => {
    const config = loadConfig({ ...minimal, PORT: '8080', INBOX_MAX_REQUESTS: '25' });

    expect(config.PORT).toBe(8080);
    expect(config.INBOX_MAX_REQUESTS).toBe(25);
  });

  it.each([
    ['true', true],
    ['1', true],
    ['false', false],
    ['0', false],
  ])('parses ALLOW_PRIVATE_REPLAY_TARGETS=%s strictly', (input, expected) => {
    expect(loadConfig({ ...minimal, ALLOW_PRIVATE_REPLAY_TARGETS: input })).toMatchObject({
      ALLOW_PRIVATE_REPLAY_TARGETS: expected,
    });
  });

  it('rejects a boolean spelled any other way rather than guessing', () => {
    // "yes" quietly becoming false is exactly the kind of silent misconfiguration that turns a guard
    // off in production without anybody noticing.
    expect(() => loadConfig({ ...minimal, ALLOW_PRIVATE_REPLAY_TARGETS: 'yes' })).toThrow(
      ConfigError,
    );
  });

  it('strips a trailing slash from PUBLIC_BASE_URL so capture URLs are well formed', () => {
    const config = loadConfig({ ...minimal, PUBLIC_BASE_URL: 'https://hooks.example.com///' });

    expect(config.PUBLIC_BASE_URL).toBe('https://hooks.example.com');
    expect(captureUrlFor(config, 'abc123')).toBe('https://hooks.example.com/i/abc123');
  });

  it('rejects a PUBLIC_BASE_URL that is not a URL', () => {
    expect(() => loadConfig({ ...minimal, PUBLIC_BASE_URL: 'hooks.example.com' })).toThrow(
      ConfigError,
    );
  });

  it('splits and trims the CORS origin list', () => {
    const config = loadConfig({
      ...minimal,
      CORS_ALLOWED_ORIGINS: 'http://localhost:5173, https://app.example.com ,',
    });

    expect(config.CORS_ALLOWED_ORIGINS).toEqual([
      'http://localhost:5173',
      'https://app.example.com',
    ]);
  });

  it.each([
    // `new URL('localhost:5173')` parses with the protocol "localhost:", so a bare host:port looks
    // like a valid URL to a naive check and would then never match a real browser Origin header.
    ['bare host:port', 'localhost:5173'],
    ['no scheme', 'app.example.com'],
    ['unsupported scheme', 'ftp://app.example.com'],
    ['not a URL at all', 'nonsense'],
  ])('rejects a CORS entry that is not an http(s) origin (%s)', (_label, value) => {
    expect(() => loadConfig({ ...minimal, CORS_ALLOWED_ORIGINS: value })).toThrow(ConfigError);
  });

  it('normalises an origin with a trailing path or slash', () => {
    const config = loadConfig({
      ...minimal,
      CORS_ALLOWED_ORIGINS: 'https://app.example.com/,http://localhost:5173',
    });

    expect(config.CORS_ALLOWED_ORIGINS).toEqual([
      'https://app.example.com',
      'http://localhost:5173',
    ]);
  });

  it('caps the SSE backlog at the shared contract limit', () => {
    expect(() => loadConfig({ ...minimal, SSE_BACKLOG_LIMIT: '100000' })).toThrow(ConfigError);
  });

  describe('production guards', () => {
    const production = { ...minimal, NODE_ENV: 'production' } as const;

    it('requires an ops token', () => {
      expect(() => loadConfig({ ...production })).toThrow(/OPS_TOKEN/);
    });

    it('requires the ops token to be long enough to be worth having', () => {
      expect(() => loadConfig({ ...production, OPS_TOKEN: 'short' })).toThrow(ConfigError);
    });

    it('refuses to allow private replay targets', () => {
      expect(() =>
        loadConfig({
          ...production,
          OPS_TOKEN: 'a'.repeat(32),
          ALLOW_PRIVATE_REPLAY_TARGETS: 'true',
        }),
      ).toThrow(/ALLOW_PRIVATE_REPLAY_TARGETS/);
    });

    it('refuses a wildcard CORS origin', () => {
      expect(() =>
        loadConfig({ ...production, OPS_TOKEN: 'a'.repeat(32), CORS_ALLOWED_ORIGINS: '*' }),
      ).toThrow(/CORS_ALLOWED_ORIGINS/);
    });

    it('accepts a well-formed production configuration', () => {
      const config = loadConfig({
        ...production,
        OPS_TOKEN: 'a'.repeat(32),
        PUBLIC_BASE_URL: 'https://hooks.example.com',
        CORS_ALLOWED_ORIGINS: 'https://app.example.com',
      });

      expect(config.NODE_ENV).toBe('production');
      expect(config.OPS_TOKEN).toHaveLength(32);
    });

    it('allows a wildcard CORS origin outside production', () => {
      expect(loadConfig({ ...minimal, CORS_ALLOWED_ORIGINS: '*' }).CORS_ALLOWED_ORIGINS).toEqual([
        '*',
      ]);
    });
  });
});
