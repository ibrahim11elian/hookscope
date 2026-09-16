import { InboxPage } from './pages/InboxPage';
import { LandingPage } from './pages/LandingPage';
import { tokenFor } from './lib/tokenStore';

export function App() {
  const match = /^\/inbox\/([^/]+)\/?$/.exec(window.location.pathname);
  if (match?.[1] !== undefined) {
    return <InboxPage inboxId={match[1]} initialToken={tokenFor(match[1])} />;
  }
  return <LandingPage />;
}
