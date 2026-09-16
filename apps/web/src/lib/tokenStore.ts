const key = (inboxId: string) => `hookscope:inbox:${inboxId}`;

export function tokenFor(inboxId: string): string | null {
  const fragment = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const fromFragment = fragment.get('t');
  if (fromFragment !== null) {
    localStorage.setItem(key(inboxId), fromFragment);
    history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
    return fromFragment;
  }
  return localStorage.getItem(key(inboxId));
}

export function storeToken(inboxId: string, token: string): void {
  localStorage.setItem(key(inboxId), token);
}
