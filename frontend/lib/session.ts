// Who is looking, on the pages' server: the API says, from the cookie of the request (GET /me). Nothing about the login is decided here.
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import type { MeResponse } from '../../api/contract';
import { authDisabled } from './authMode';

export type Me = MeResponse; // { email, name, admin }

const API_URL = process.env.API_URL ?? 'http://127.0.0.1:3006';

// With AUTH_MODE=off (a developer's machine, never the server) everyone is this person, and the API of that machine lets everyone in.
const DEV: Me = { email: 'dev@localhost', name: 'Developer', role: 'admin', admin: true };

export async function meFromCookie(cookie: string | null): Promise<Me | null> {
  if (authDisabled()) return DEV;
  if (!cookie) return null;
  const res = await fetch(`${API_URL}/me`, { headers: { cookie }, cache: 'no-store' });
  if (res.status === 401) return null;
  if (!res.ok) throw new Error(`reading API: ${res.status} on /me`);
  return res.json();
}

export async function currentUser(): Promise<Me | null> {
  return meFromCookie((await headers()).get('cookie'));
}

// For every page that needs to know the person (the settings, the menu): the person, or off to the login.
export async function requireUser(): Promise<Me> {
  const me = await currentUser();
  if (!me) redirect('/login');
  return me;
}
