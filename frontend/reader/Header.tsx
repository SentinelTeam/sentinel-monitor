import Image from 'next/image';
import Link from 'next/link';
import icon from '../app/icon.png';
import { RESEARCH_TABS } from '../ask/ResearchTabs';
import { UserMenu } from '../auth/UserMenu';
import { canOpen } from '../lib/roles';
import { currentUser } from '../lib/session';
import { signalsTabs } from '../signals/SignalsTabs';

// Where the reader is: the page of the menu to mark as open, or none of them.
export type Place =
  | { section: 'digest' }
  | { section: 'map' }
  | { section: 'signals' }
  | { section: 'research' }
  | { section: 'settings' }
  | null;

// The menu shows what the person's role opens (lib/roles.ts); the rest is not offered, and the API refuses it anyway.
export async function Header({
  place,
  children,
}: {
  place: Place;
  children?: React.ReactNode; // a bar under the menu
}) {
  const me = await currentUser();
  const role = me?.role ?? 'reader';
  return (
    <header className="top">
      <div className="top-bar">
        <Link href="/digest" className="wordmark">
          {/* The same file as the browser tab's icon (app/icon.png). Not resized by the server: it is 19 KB. */}
          <Image src={icon} alt="" width={24} height={24} unoptimized />
          SENTINEL MONITOR
        </Link>
        <nav className="nav" aria-label="Main">
          <Link
            href="/digest"
            className={`nav-item${place?.section === 'digest' ? ' active' : ''}`}
            aria-current={place?.section === 'digest' ? 'page' : undefined}
          >
            Digest
          </Link>
          <Link
            href="/map"
            className={`nav-item${place?.section === 'map' ? ' active' : ''}`}
            aria-current={place?.section === 'map' ? 'page' : undefined}
          >
            Map
          </Link>
          {canOpen(role, 'signals') && (
            <NavGroup label="Signals" href="/possibly-new" on={place?.section === 'signals'} tabs={signalsTabs(role)} />
          )}
          {canOpen(role, 'research') && (
            <NavGroup label="Research" href="/research" on={place?.section === 'research'} tabs={RESEARCH_TABS} />
          )}
          <UserMenu me={me} onSettings={place?.section === 'settings'} />
        </nav>
      </div>
      {children}
    </header>
  );
}

// A page of the menu that has tabs: the link goes to its first tab, and the tabs are listed under it while the pointer is over it
// (or the keyboard is in it), so any of them is one click away.
function NavGroup({
  label,
  href,
  on,
  tabs,
}: {
  label: string;
  href: string;
  on: boolean;
  tabs: { tab: string; label: string; href: string }[];
}) {
  return (
    <div className="nav-group">
      <Link href={href} className={`nav-item${on ? ' active' : ''}`} aria-current={on ? 'page' : undefined}>
        {label}
      </Link>
      {tabs.length > 1 && (
        <div className="nav-sub">
          {tabs.map((t) => (
            <Link key={t.tab} href={t.href}>
              {t.label}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
