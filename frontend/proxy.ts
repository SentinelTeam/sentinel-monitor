// Before the pages that need a person (Browse, Research, Settings) and the calls behind them: no session cookie, no entry (a page goes to the
// login, an API call gets a 401). A call may bring a bearer token in place of the cookie: the session of a terminal that signed in with a code
// (pnpm tui login; the code is approved on /device, which needs a person). The Digest and the Weekly are open to anyone, as to a reader. This only looks for the
// cookie, which is quick and is all a proxy should do on every request; whether the session is real is asked of the database by
// the API, which every read and every change goes through with the cookie (lib/api.ts, lib/forward.ts).
import { getSessionCookie } from 'better-auth/cookies';
import { NextResponse, type NextRequest } from 'next/server';
import { authDisabled } from './lib/authMode';
import { bearerOf } from './lib/forward';

const MEMBERS_ONLY = [
  '/browse',
  '/research',
  '/ask',
  '/countries',
  '/settings',
  '/possibly-new/chan',
  '/no-access',
  '/device',
  '/api',
];

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const needsPerson = MEMBERS_ONLY.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  if (!needsPerson || authDisabled() || getSessionCookie(request)) return NextResponse.next();
  if (pathname.startsWith('/api/')) {
    // Whether the token is a session is the API's to say, as with the cookie.
    if (bearerOf(request.headers.get('authorization'))) return NextResponse.next();
    return NextResponse.json({ error: 'sign in first' }, { status: 401 });
  }
  // Behind the reverse proxy the address in the request can be the server's own: go back to the one people use.
  const login = new URL('/login', process.env.BETTER_AUTH_URL || request.url);
  login.searchParams.set('next', pathname + search);
  return NextResponse.redirect(login);
}

// Everything except the files of the app itself, the login page and Better Auth's own routes.
export const config = { matcher: ['/((?!_next/static|_next/image|favicon.ico|login|api/auth).*)'] };
