'use client';
import { authClient } from '../lib/authClient';

export function SignOutButton() {
  return (
    <button
      type="button"
      className="link"
      onClick={async () => {
        await authClient.signOut();
        window.location.assign('/login');
      }}
    >
      sign out
    </button>
  );
}
