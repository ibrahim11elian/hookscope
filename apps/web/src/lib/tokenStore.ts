/**
 * Capability tokens are kept in memory for this tab and, when the browser allows it, in
 * localStorage so the inbox can be reopened later. Storage can be unavailable (private modes,
 * quota, policy); callers get told so they can warn the user instead of losing the token silently.
 * Signing secrets never pass through this module.
 */
const PREFIX = 'hookscope:inbox:';
const memory = new Map<string, string>();

const key = (inboxId: string) => `${PREFIX}${inboxId}`;

export interface TokenLookup {
  readonly token: string | null;
  readonly persisted: boolean;
}

/** A `#t=` fragment never reaches the server; it is consumed once and removed from the URL. */
function takeFragmentToken(): string | null {
  const fragment = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const token = fragment.get('t');
  if (token === null) return null;
  history.replaceState(history.state, '', `${window.location.pathname}${window.location.search}`);
  return token.trim() || null;
}

function readStored(inboxId: string): string | null {
  try {
    return localStorage.getItem(key(inboxId));
  } catch {
    return null;
  }
}

export function lookupToken(inboxId: string): TokenLookup {
  const fromFragment = takeFragmentToken();
  if (fromFragment !== null)
    return { token: fromFragment, persisted: rememberToken(inboxId, fromFragment) };
  const stored = readStored(inboxId);
  const inMemory = memory.get(inboxId);
  if (inMemory !== undefined) return { token: inMemory, persisted: stored === inMemory };
  return { token: stored, persisted: stored !== null };
}

/** Returns whether the token was persisted; it is always kept in memory for this tab. */
/** The token saved for an inbox, without consuming a token in the page's URL fragment. */
export function savedToken(inboxId: string): string | null {
  return memory.get(inboxId) ?? readStored(inboxId);
}

export function rememberToken(inboxId: string, token: string): boolean {
  memory.set(inboxId, token);
  try {
    localStorage.setItem(key(inboxId), token);
    return true;
  } catch {
    return false;
  }
}

/** Returns whether browser storage could be cleared; the in-memory copy is always dropped. */
export function forgetToken(inboxId: string): boolean {
  memory.delete(inboxId);
  try {
    localStorage.removeItem(key(inboxId));
    return true;
  } catch {
    return false;
  }
}

/** Inbox ids with a token saved in this browser, for the "return to an inbox" list. */
export function savedInboxIds(): string[] {
  const ids = new Set(memory.keys());
  try {
    for (let index = 0; index < localStorage.length; index += 1) {
      const name = localStorage.key(index);
      if (name?.startsWith(PREFIX) === true) ids.add(name.slice(PREFIX.length));
    }
  } catch {
    // Storage is unavailable; only the in-memory tokens for this tab can be listed.
  }
  return [...ids].sort();
}
