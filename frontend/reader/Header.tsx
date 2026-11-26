import Link from 'next/link';
import { UserMenu } from '../auth/UserMenu';
import { canOpen } from '../lib/roles';
import { currentUser } from '../lib/session';

// Explore is an empty placeholder ("Nothing here is built yet"), so it is hidden too. Set to true to bring it back.
const SHOW_EXPLORE = false;

// Where the reader is: the page of the menu to mark as open, or none of them.
export type Place =
  | { section: 'digest' }
  | { section: 'explore' }
  | { section: 'map' }
  | { section: 'possibly-new' }
  | { section: 'countries' }
  | { section: 'browse' }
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
          SENTINEL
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
          {canOpen(role, 'possibly-new') && (
            <Link
              href="/possibly-new"
              className={`nav-item${place?.section === 'possibly-new' ? ' active' : ''}`}
              aria-current={place?.section === 'possibly-new' ? 'page' : undefined}
            >
              Possibly new
            </Link>
          )}
          {canOpen(role, 'countries') && (
            <Link
              href="/countries"
              className={`nav-item${place?.section === 'countries' ? ' active' : ''}`}
              aria-current={place?.section === 'countries' ? 'page' : undefined}
            >
              Countries
            </Link>
          )}
          {canOpen(role, 'browse') && (
            <Link
              href="/browse"
              className={`nav-item${place?.section === 'browse' ? ' active' : ''}`}
              aria-current={place?.section === 'browse' ? 'page' : undefined}
            >
              Browse
            </Link>
          )}
          {canOpen(role, 'research') && (
            <Link
              href="/research"
              className={`nav-item${place?.section === 'research' ? ' active' : ''}`}
              aria-current={place?.section === 'research' ? 'page' : undefined}
            >
              Research
            </Link>
          )}
          {canOpen(role, 'settings') && (
            <Link
              href="/settings"
              className={`nav-item${place?.section === 'settings' ? ' active' : ''}`}
              aria-current={place?.section === 'settings' ? 'page' : undefined}
            >
              Settings
            </Link>
          )}
          {SHOW_EXPLORE && (
            <Link
              href="/explore"
              className={`nav-item${place?.section === 'explore' ? ' active' : ''}`}
              aria-current={place?.section === 'explore' ? 'page' : undefined}
            >
              Explore
            </Link>
          )}
          <UserMenu me={me} />
        </nav>
      </div>
      {children}
    </header>
  );
}
