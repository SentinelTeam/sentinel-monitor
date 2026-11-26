// The end of the menu: the person who is signed in, as their initials, which open the account menu (auth/AccountMenu.tsx); or a way in
// for someone who is not signed in. With the login off (a developer's machine) the menu is there without "Sign out".
import Link from 'next/link';
import { authDisabled } from '../lib/authMode';
import type { Me } from '../lib/session';
import { canOpen, ROLE_HELP } from '../lib/roles';
import { AccountMenu } from './AccountMenu';
import { initials } from './initials';

export function UserMenu({ me, onSettings }: { me: Me | null; onSettings: boolean }) {
  if (!me)
    return (
      <Link href="/login" className="nav-item">
        Sign in
      </Link>
    ); // anyone may read the Digest; the rest needs a person
  return (
    <AccountMenu
      label={initials(me.name, me.email)}
      email={me.email}
      role={me.role}
      roleHelp={`${me.role}: ${ROLE_HELP[me.role]}`}
      settings={canOpen(me.role, 'settings')}
      onSettings={onSettings}
      signOut={!authDisabled()}
    />
  );
}
