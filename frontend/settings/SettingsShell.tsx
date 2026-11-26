// The frame of the Settings pages (administrators only): the menu, the title and the side list of sections. One section per page.
import Link from 'next/link';
import { Header } from '../reader/Header';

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
      <Header place={{ section: 'settings' }} />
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
        </nav>
        <main className="st-main">{children}</main>
      </div>
    </>
  );
}
