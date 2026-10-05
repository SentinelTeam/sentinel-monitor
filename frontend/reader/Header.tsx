import Link from 'next/link';
import type { Period } from '../../api/contract';
import type { Theme } from '../lib/theme';
import { ThemeToggle } from './ThemeToggle';

export function Header({ active, links, stamp, theme, children }: {
  active?: Period; // none on the story page
  links: Record<Period, string>;
  stamp?: string; // "Mon 5 Oct 2026 · 06:00 UTC": the end of the period on screen
  theme: Theme;
  children?: React.ReactNode; // the filter bar, on Daily and Weekly
}) {
  return (
    <header className="top">
      <div className="top-bar">
        <Link href="/daily" className="wordmark">SENTINEL</Link>
        <nav className="nav" aria-label="Reports">
          <Link href={links.daily} aria-current={active === 'daily' ? 'page' : undefined}>Daily</Link>
          <Link href={links.weekly} aria-current={active === 'weekly' ? 'page' : undefined}>Weekly</Link>
        </nav>
        <div className="top-right">
          {stamp && <span className="mono">{stamp}</span>}
          <ThemeToggle initial={theme} />
        </div>
      </div>
      {children}
    </header>
  );
}
