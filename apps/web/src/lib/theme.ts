import { useSyncExternalStore } from 'react';

export type Theme = 'light' | 'dark';

const KEY = 'hookscope:theme';
const CHANGE = 'hookscope:theme';

function current(): Theme {
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(CHANGE, onChange);
  return () => {
    window.removeEventListener(CHANGE, onChange);
  };
}

export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, current);
}

/** index.html applies the saved or system theme before first paint; this switches and saves it. */
export function setTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    // Storage unavailable: the choice lasts for this page only.
  }
  window.dispatchEvent(new Event(CHANGE));
}
