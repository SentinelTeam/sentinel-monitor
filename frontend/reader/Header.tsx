import Link from 'next/link';
import { REPORTS, type ReportKey } from '../lib/urls';
import { ReportsMenu } from './ReportsMenu';

// Where the reader is: a report (Reports menu), Explore, or neither (a story page).
export type Place = { section: 'digest' } | { section: 'reports'; report: ReportKey } | { section: 'explore' } | null;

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
          <ReportsMenu
            items={REPORTS.map((r) => ({ key: r.key, label: r.label, href: reportLinks[r.key] }))}
            current={place?.section === 'reports' ? place.report : null}
          />
          <Link href="/explore" className={`nav-item${place?.section === 'explore' ? ' active' : ''}`} aria-current={place?.section === 'explore' ? 'page' : undefined}>
            Explore
          </Link>
        </nav>
      </div>
      {children}
    </header>
  );
}
