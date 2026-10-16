import Link from 'next/link';
import { REPORTS, type ReportKey } from '../lib/urls';
import { UserMenu } from '../auth/UserMenu';
import { ReportsMenu } from './ReportsMenu';

// The Reports menu (Daily, Weekly, AI daily, AI weekly) opens the stories-based pages, which still show mock data: stories are no
// longer produced (analyze/stories/). Hidden so analysts only meet real pages; the pages and their addresses still work. Set to true to bring it back.
const SHOW_REPORTS_MENU = false;
// Explore is an empty placeholder ("Nothing here is built yet"), so it is hidden too. Set to true to bring it back.
const SHOW_EXPLORE = false;

// Where the reader is: a report (Reports menu), Explore, or neither (a story page).
export type Place = { section: 'digest' } | { section: 'reports'; report: ReportKey } | { section: 'explore' } | { section: 'browse' } | { section: 'ask' } | { section: 'settings' } | null;

export function Header({ place, reportLinks, children }: {
  place: Place;
  reportLinks: Record<ReportKey, string>;
  children?: React.ReactNode; // the filter bar, on the reports
}) {
  return (
    <header className="top">
      <div className="top-bar">
        <Link href="/digest" className="wordmark">SENTINEL</Link>
        <nav className="nav" aria-label="Main">
          <Link href="/digest" className={`nav-item${place?.section === 'digest' ? ' active' : ''}`} aria-current={place?.section === 'digest' ? 'page' : undefined}>
            Digest
          </Link>
          {SHOW_REPORTS_MENU && (
            <ReportsMenu
              items={REPORTS.map((r) => ({ key: r.key, label: r.label, href: reportLinks[r.key] }))}
              current={place?.section === 'reports' ? place.report : null}
            />
          )}
          <Link href="/browse" className={`nav-item${place?.section === 'browse' ? ' active' : ''}`} aria-current={place?.section === 'browse' ? 'page' : undefined}>
            Browse
          </Link>
          <Link href="/ask" className={`nav-item${place?.section === 'ask' ? ' active' : ''}`} aria-current={place?.section === 'ask' ? 'page' : undefined}>
            Ask
          </Link>
          <Link href="/settings" className={`nav-item${place?.section === 'settings' ? ' active' : ''}`} aria-current={place?.section === 'settings' ? 'page' : undefined}>
            Settings
          </Link>
          {SHOW_EXPLORE && (
            <Link href="/explore" className={`nav-item${place?.section === 'explore' ? ' active' : ''}`} aria-current={place?.section === 'explore' ? 'page' : undefined}>
              Explore
            </Link>
          )}
          <UserMenu />
        </nav>
      </div>
      {children}
    </header>
  );
}
