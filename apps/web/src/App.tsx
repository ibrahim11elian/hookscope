import { usePathname } from './lib/navigation';
import { InboxPage } from './pages/InboxPage';
import { LandingPage } from './pages/LandingPage';

export function App() {
  const pathname = usePathname();
  const match = /^\/inbox\/([^/]+)\/?$/.exec(pathname);
  const encoded = match?.[1];
  if (encoded !== undefined) {
    let inboxId: string;
    try {
      inboxId = decodeURIComponent(encoded);
    } catch {
      inboxId = encoded;
    }
    return <InboxPage key={inboxId} inboxId={inboxId} />;
  }
  return <LandingPage />;
}
