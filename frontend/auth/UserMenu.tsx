// The person who is signed in, at the end of the menu, and the way out. Shows nothing when the login is off (a developer's machine).
import { authDisabled } from '../lib/authMode';
import { currentUser } from '../lib/session';
import { SignOutButton } from './SignOutButton';

export async function UserMenu() {
  if (authDisabled()) return null;
  const me = await currentUser();
  if (!me) return null;
  return (
    <span className="user-menu">
      <span className="muted" title={me.admin ? 'Can change the settings' : undefined}>{me.email}{me.admin ? ' · admin' : ''}</span>
      <SignOutButton />
    </span>
  );
}
