// Who is looking, on the pages' server: the API says, from the cookie of the request (GET /me). Nothing about the login is decided here.
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import type { MeResponse } from '../../api/contract';
import { authDisabled } from './authMode';
import { atLeast, type Role } from './roles';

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

// Asked once per request, however many parts of a page want to know (the menu, the page).
export const currentUser = cache(async (): Promise<Me | null> => meFromCookie((await headers()).get('cookie')));

// For every page that needs to know the person (the settings, the menu): the person, or off to the login.
export async function requireUser(): Promise<Me> {
  const me = await currentUser();
  if (!me) redirect('/login');
  return me;
}

// For a page that needs a role: the person, or off to the friendly page that says what is missing (the API refuses the data anyway).
export async function requireRole(minimum: Role): Promise<Me> {
  const me = await requireUser();
  if (!atLeast(me.role, minimum)) redirect(`/no-access?need=${minimum}`);
  return me;
}
