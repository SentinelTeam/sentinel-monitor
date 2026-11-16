// Before the pages that need a person (Browse, Research, Settings) and the calls behind them: no session cookie, no entry (a page goes to the
// login, an API call gets a 401). The Digest and the Weekly are open to anyone, as to a reader. This only looks for the
// cookie, which is quick and is all a proxy should do on every request; whether the session is real is asked of the database by
// the API, which every read and every change goes through with the cookie (lib/api.ts, lib/forward.ts).
import { getSessionCookie } from 'better-auth/cookies';
import { NextResponse, type NextRequest } from 'next/server';
import { authDisabled } from './lib/authMode';

const MEMBERS_ONLY = [
  '/browse',
  '/research',
  '/ask',
  '/countries',
  '/settings',
  '/possibly-new/chan',
  '/no-access',
  '/api',
];

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const needsPerson = MEMBERS_ONLY.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  if (!needsPerson || authDisabled() || getSessionCookie(request)) return NextResponse.next();
  if (pathname.startsWith('/api/')) return NextResponse.json({ error: 'sign in first' }, { status: 401 });
  // Behind the reverse proxy the address in the request can be the server's own: go back to the one people use.
  const login = new URL('/login', process.env.BETTER_AUTH_URL || request.url);
  login.searchParams.set('next', pathname + search);
  return NextResponse.redirect(login);
}

// Everything except the files of the app itself, the login page and Better Auth's own routes.
export const config = { matcher: ['/((?!_next/static|_next/image|favicon.ico|login|api/auth).*)'] };
