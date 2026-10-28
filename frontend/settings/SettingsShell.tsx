// The frame of the Settings pages (administrators only): the menu, the title and the side list of sections. One section per page.
// The sources without settings yet (Reddit, News feeds, 4chan) will be sections of it, the same way.
import Link from 'next/link';
import { reportLinks } from '../lib/urls';
import { Header } from '../reader/Header';

// Reddit, News feeds and 4chan have no settings yet: they were greyed-out names with nothing behind them, so they are hidden.
// Set to true to show them again when one of them gets a section.
const SHOW_OTHER_SOURCES = false;

export type SettingsSection = 'twitter' | 'analysis' | 'export' | 'users';

export function SettingsShell({ active, children }: { active: SettingsSection; children: React.ReactNode }) {
  const item = (section: SettingsSection, href: string, label: string) =>
    active === section ? (
      <span className="st-side-item active" aria-current="page">
        {label}
      </span>
    ) : (
      <Link href={href} className="st-side-item">
        {label}
      </Link>
    );
  return (
    <>
      <Header place={{ section: 'settings' }} reportLinks={reportLinks({})} />
      <div className="head">
        <div className="head-title">
          <h1>Settings</h1>
        </div>
      </div>
      <div className="page st-page">
        <nav className="st-side" aria-label="Sections">
          {item('twitter', '/settings', 'Twitter')}
          {item('analysis', '/settings/analysis', 'Analysis')}
          {item('export', '/settings/export', 'Export')}
          {item('users', '/settings/users', 'Users')}
          {SHOW_OTHER_SOURCES && (
            <>
              <span className="st-side-item muted" title="Not here yet">
                Reddit
              </span>
              <span className="st-side-item muted" title="Not here yet">
                News feeds
              </span>
              <span className="st-side-item muted" title="Not here yet">
                4chan
              </span>
            </>
          )}
        </nav>
        <main className="st-main">{children}</main>
      </div>
    </>
  );
}
