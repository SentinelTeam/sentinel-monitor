'use client';
// The person's initials at the end of the menu, and under them: who they are, Settings (for those who may open it) and the way out.
// Closes on a pick, a click outside, or Escape.
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { authClient } from '../lib/authClient';

export function AccountMenu({
  label,
  email,
  role,
  roleHelp,
  settings,
  onSettings,
  signOut,
}: {
  label: string; // the initials
  email: string;
  role: string;
  roleHelp: string; // what the role opens, in a sentence
  settings: boolean; // may this person open Settings
  onSettings: boolean; // Settings is the page on screen
  signOut: boolean; // false when the login is off: there is nothing to sign out of
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="account" ref={ref}>
      <button
        type="button"
        className={`nav-item account-button${onSettings ? ' active' : ''}`}
        aria-haspopup="true"
        aria-expanded={open}
        aria-label={`Account: ${email}`}
        onClick={() => setOpen(!open)}
      >
        {label} <span aria-hidden="true">▾</span>
      </button>
      {open && (
        <div className="account-menu">
          <div className="account-who">
            <div>{email}</div>
            <div className="muted" title={roleHelp}>
              {role}
            </div>
          </div>
          {settings && (
            <Link href="/settings" aria-current={onSettings ? 'page' : undefined} onClick={() => setOpen(false)}>
              Settings
            </Link>
          )}
          {signOut && (
            <button
              type="button"
              onClick={async () => {
                await authClient.signOut();
                window.location.assign('/login');
              }}
            >
              Sign out
            </button>
          )}
        </div>
      )}
    </div>
  );
}
