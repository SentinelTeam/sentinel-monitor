// The person who is signed in and their role, at the end of the menu, and the way out. Shows nothing when the login is off (a developer's machine).
import { authDisabled } from '../lib/authMode';
import type { Me } from '../lib/session';
import { ROLE_HELP } from '../lib/roles';
import { SignOutButton } from './SignOutButton';

export function UserMenu({ me }: { me: Me | null }) {
  if (authDisabled() || !me) return null;
  return (
    <span className="user-menu">
      <span className="muted" title={`${me.role}: ${ROLE_HELP[me.role]}`}>{me.email} · {me.role}</span>
      <SignOutButton />
    </span>
  );
}
