/** POSIX single-quote quoting: safe for any value in sh, bash and zsh. */
export function shellQuote(value: string): string {
  return /^[\w@%+=:,./-]+$/.test(value) ? value : `'${value.replace(/'/g, `'\\''`)}'`;
}

/** Parses an http(s) URL, or returns a message describing what is wrong with it. */
export function parseHttpUrl(value: string): URL | string {
  const trimmed = value.trim();
  if (trimmed === '') return 'Enter a URL.';
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return 'Enter a full URL, including http:// or https://.';
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'Use an http or https URL.';
  return url;
}

/**
 * The API base the CLI should dial. The API builds capture URLs as `{publicBase}/i/{ingestKey}`,
 * so everything before `/i/` is the API base.
 */
export function apiBaseFromCaptureUrl(captureUrl: string): string {
  const url = new URL(captureUrl);
  const prefix = url.pathname.replace(/\/i\/[^/]*\/?$/, '');
  return `${url.origin}${prefix}`.replace(/\/+$/, '');
}

/**
 * Asks for the token without echoing it and without it entering shell history, then exports it
 * for the CLI, which reads HOOKSCOPE_TOKEN when --token is absent. Works in bash and zsh.
 */
export const TOKEN_PROMPT = 'read -rs HOOKSCOPE_TOKEN && export HOOKSCOPE_TOKEN';

/** Builds the CLI from a checkout and puts `hookscope` on this shell's PATH, as an alias. */
export const INSTALL_COMMANDS = [
  'pnpm install',
  "pnpm --filter '@hookscope/cli...' build",
  'alias hookscope="node $PWD/apps/cli/dist/index.js"',
].join('\n');

export interface AgentCommandInput {
  readonly apiUrl: string;
  readonly inboxId: string;
  readonly target: string;
}

/** The commands shown and copied in the agent sheet. They never contain the token. */
export function agentCommandLines(input: AgentCommandInput): readonly string[] {
  return [
    TOKEN_PROMPT,
    [
      'hookscope forward',
      `    --inbox ${shellQuote(input.inboxId)}`,
      `    --to ${shellQuote(input.target)}`,
      `    --api ${shellQuote(input.apiUrl)}`,
    ].join(' \\\n'),
  ];
}

/** Bullets for every character but the last four, so two tokens can still be told apart. */
export function maskToken(token: string): string {
  return `${'•'.repeat(20)}${token.slice(-4)}`;
}

/** `localhost:3000` from `http://localhost:3000/webhooks`: the part a button has room for. */
export function shortTarget(target: string): string {
  try {
    return new URL(target).host;
  } catch {
    return target;
  }
}
