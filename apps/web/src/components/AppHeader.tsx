import type { MouseEvent, ReactNode } from 'react';

import { navigate } from '../lib/navigation';
import { setTheme, useTheme } from '../lib/theme';
import { BrandMark, Icon } from './Icons';

/** Follows a same-app link without a reload, keeping in-memory tokens for this tab. */
export function onAppLink(event: MouseEvent<HTMLAnchorElement>): void {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0)
    return;
  event.preventDefault();
  navigate(event.currentTarget.pathname);
}

export function Brand() {
  return (
    <a className="brand" href="/" onClick={onAppLink}>
      <BrandMark />
      hookscope
    </a>
  );
}

export function ThemeToggle() {
  const theme = useTheme();
  const next = theme === 'dark' ? 'light' : 'dark';
  return (
    <button
      type="button"
      className="btn btn-icon"
      aria-label={`Switch to the ${next} theme`}
      title={`Switch to the ${next} theme`}
      onClick={() => {
        setTheme(next);
      }}
    >
      <Icon name="contrast" size={15} />
    </button>
  );
}

interface Props {
  /** Shown after the brand, e.g. the inbox name. */
  readonly context?: ReactNode;
  /** Takes the flexible middle of the bar, e.g. the capture URL. */
  readonly center?: ReactNode;
  readonly children?: ReactNode;
}

export function AppHeader({ context, center, children }: Props) {
  return (
    <header className="topbar">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <Brand />
      {context}
      <span className="topbar-spacer" />
      {center}
      <div className="topbar-actions">
        {children}
        <ThemeToggle />
      </div>
    </header>
  );
}
