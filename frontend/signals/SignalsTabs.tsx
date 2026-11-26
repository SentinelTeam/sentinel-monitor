// The tabs of Signals, what is not in the report yet: Possibly new (kept items that nothing earlier resembles), the same for 4chan (unrated), and
// Countries (what commenters in a country talk about). Each tab is a page of its own, at its own address. The first is open to anyone;
// the other two are for analysts and above, and are not offered to a reader.
import Link from 'next/link';
import { atLeast, type Role } from '../lib/roles';
import { currentUser } from '../lib/session';

export type SignalsTab = 'possibly-new' | 'chan' | 'countries';

const TABS: { tab: SignalsTab; label: string; href: string; needs: Role }[] = [
  { tab: 'possibly-new', label: 'Possibly new', href: '/possibly-new', needs: 'reader' },
  { tab: 'chan', label: '4chan, unrated', href: '/possibly-new/chan', needs: 'analyst' },
  { tab: 'countries', label: 'Countries', href: '/countries', needs: 'analyst' },
];

// The tabs a role is offered: on the page, and under "Signals" in the menu (reader/Header.tsx).
export const signalsTabs = (role: Role) => TABS.filter((t) => atLeast(role, t.needs));

export async function SignalsTabs({
  current,
  children,
}: {
  current: SignalsTab;
  children?: React.ReactNode; // shown after the tabs: the ⓘ of the tab on screen
}) {
  const role = (await currentUser())?.role ?? 'reader';
  return (
    <nav className="st-tabs" aria-label="Signals">
      {signalsTabs(role).map((t) => (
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
