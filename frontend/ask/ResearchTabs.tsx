// The tabs of Research, the ways of looking for something yourself, from the most worked to the plainest: Research (an agent searches and writes
// a report), Quick lookup (one search, one answer) and Browse (the stored items, filtered by hand). Each tab is a page of its own.
import Link from 'next/link';

export type ResearchTab = 'research' | 'lookup' | 'tweets' | 'browse';

// The Tweet lists tab is not offered: asking over a list has not been run against a real model yet. The page is still there at
// /research?mode=tweets, and its asks at their own addresses. Set this to true to offer the tab.
const SHOW_TWEET_LISTS = false;

// On the page, and under "Research" in the menu (reader/Header.tsx).
export const RESEARCH_TABS: { tab: ResearchTab; label: string; href: string }[] = [
  { tab: 'research', label: 'Research', href: '/research' },
  { tab: 'lookup', label: 'Quick lookup', href: '/research?mode=lookup' },
  ...(SHOW_TWEET_LISTS ? [{ tab: 'tweets' as const, label: 'Tweet lists', href: '/research?mode=tweets' }] : []),
  { tab: 'browse', label: 'Browse', href: '/browse' },
];

export function ResearchTabs({
  current,
  children,
}: {
  current: ResearchTab;
  children?: React.ReactNode; // shown after the tabs: the ⓘ of the tab on screen
}) {
  return (
    <nav className="st-tabs" aria-label="What to do">
      {RESEARCH_TABS.map((t) => (
        <Link
          key={t.tab}
          href={t.href}
          className={t.tab === current ? 'on' : undefined}
          aria-current={t.tab === current ? 'page' : undefined}
        >
          {t.label}
        </Link>
      ))}
      {children}
    </nav>
  );
}
