// Before any page or API route: no session cookie, no entry (a page goes to the login, an API call gets a 401). This only looks for the
// cookie, which is quick and is all a proxy should do on every request; whether the session is real is asked of the database by
// the API, which every read and every change goes through with the cookie (lib/api.ts, lib/forward.ts).
import { getSessionCookie } from 'better-auth/cookies';
import { NextResponse, type NextRequest } from 'next/server';
import { authDisabled } from './lib/authMode';

export function proxy(request: NextRequest) {
  if (authDisabled() || getSessionCookie(request)) return NextResponse.next();
  const { pathname, search } = request.nextUrl;
  if (pathname.startsWith('/api/')) return NextResponse.json({ error: 'sign in first' }, { status: 401 });
  // Behind the reverse proxy the address in the request can be the server's own: go back to the one people use.
  const login = new URL('/login', process.env.BETTER_AUTH_URL || request.url);
  login.searchParams.set('next', pathname + search);
  return NextResponse.redirect(login);
}

// Everything except the files of the app itself, the login page and Better Auth's own routes.
export const config = { matcher: ['/((?!_next/static|_next/image|favicon.ico|login|api/auth).*)'] };
