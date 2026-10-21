// The person who is signed in and their role, at the end of the menu, and the way out. Shows nothing when the login is off (a developer's machine), and a way in to someone who is not signed in.
import Link from 'next/link';
import { authDisabled } from '../lib/authMode';
import type { Me } from '../lib/session';
import { ROLE_HELP } from '../lib/roles';
import { SignOutButton } from './SignOutButton';

export function UserMenu({ me }: { me: Me | null }) {
  if (authDisabled()) return null;
  if (!me)
    return (
      <Link href="/login" className="nav-item">
        Sign in
      </Link>
    ); // anyone may read the Digest; the rest needs a person
  return (
    <span className="user-menu">
      <span className="muted" title={`${me.role}: ${ROLE_HELP[me.role]}`}>
        {me.email} · {me.role}
      </span>
      <SignOutButton />
    </span>
  );
}
