#!/usr/bin/env node

import { CAPTURE_METHODS, LIMITS } from '@hookscope/shared';

import { forward, type ForwardOptions } from './commands/forward.js';

function usage(message?: string): never {
  if (message !== undefined) process.stderr.write(`${message}\n\n`);
  process.stderr.write(
    'Usage: hookscope forward --inbox ID --token TOKEN --to URL [--api URL] [--backfill N] [--methods POST,PUT]\n',
  );
  process.exit(2);
}

function readOption(args: readonly string[], name: string): string | undefined {
  const index = args.indexOf(name);
  const value = index === -1 ? undefined : args[index + 1];
  return value?.startsWith('--') === true ? undefined : value;
}

function httpUrl(value: string, option: '--api' | '--to'): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    usage(`${option} must be a valid URL.`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    usage(`${option} must use http or https.`);
  }
  return url;
}

function optionsFrom(argv: readonly string[]): ForwardOptions {
  if (argv[0] !== 'forward') usage('The only command is forward.');
  const inboxId = readOption(argv, '--inbox');
  const token = readOption(argv, '--token');
  const target = readOption(argv, '--to');
  if (inboxId === undefined || token === undefined || target === undefined)
    usage('Missing a required option.');

  const backfill = Number(readOption(argv, '--backfill') ?? '0');
  if (!Number.isInteger(backfill) || backfill < 0 || backfill > LIMITS.agentBackfillMax) {
    usage(`--backfill must be between 0 and ${String(LIMITS.agentBackfillMax)}.`);
  }
  const methods = (readOption(argv, '--methods') ?? '')
    .split(',')
    .map((method) => method.trim().toUpperCase())
    .filter(Boolean);
  if (
    methods.some((method) => !CAPTURE_METHODS.includes(method as (typeof CAPTURE_METHODS)[number]))
  ) {
    usage('--methods contains an unsupported HTTP method.');
  }

  const targetUrl = httpUrl(target, '--to');
  const apiUrl = httpUrl(
    readOption(argv, '--api') ?? process.env.HOOKSCOPE_API_URL ?? 'http://localhost:4000',
    '--api',
  );

  return {
    apiUrl: apiUrl.href.replace(/\/+$/, ''),
    inboxId,
    token,
    target: targetUrl.href,
    backfill,
    methods,
  };
}

try {
  await forward(optionsFrom(process.argv.slice(2)));
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
