// Signing this terminal in to the site, the way `gh auth login` does (OAuth device authorization, RFC 8628; the API's side is
// api/auth/auth.ts): ask for a code, show it with the address of the page that approves it, and wait until a signed-in person has approved
// it there. What comes back is a session of that person, sent from then on as a bearer token (views.ts).
//   pnpm tui login https://<the site>     pnpm tui logout
import { TUI_CLIENT_ID } from '../api/auth/tui-client';

export interface Session {
  site: string;
  token: string;
  email: string;
  role: string;
}

// What signing in needs from outside, so that a test can give it a fake site and no waiting.
export interface Io {
  fetch: typeof fetch;
  sleep(ms: number): Promise<void>;
  say(line: string): void;
  open(url: string): void; // the browser; may do nothing
}

const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/;

// The site's address as typed, tidied: "https://m.example.org/" and "https://m.example.org/api" are "https://m.example.org".
// A token must not travel in the clear, so only https, or http on this machine.
export function siteOf(typed: string | undefined): string {
  if (!typed) throw new Error('Say which site: pnpm tui login https://<the site>');
  let url: URL;
  try {
    url = new URL(/^[a-z]+:\/\//i.test(typed) ? typed : `https://${typed}`);
  } catch {
    throw new Error(`"${typed}" is not an address`);
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOCAL.test(url.hostname)))
    throw new Error('The site must be https (http only on this machine): the sign-in would travel in the clear');
  return `${url.origin}${url.pathname.replace(/\/+$/, '').replace(/\/api$/, '')}`;
}

async function post(io: Io, url: string, body: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  let res: Response;
  try {
    res = await io.fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
  } catch (err) {
    throw new Error(`cannot reach ${new URL(url).origin}`, { cause: err });
  }
  const parsed: unknown = await res.json().catch(() => null);
  return { status: res.status, body: parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {} };
}

const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const shown = (code: string): string => (code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code);

export async function signIn(typedSite: string | undefined, io: Io): Promise<Session> {
  const site = siteOf(typedSite);
  const auth = `${site}/api/auth`;
  const asked = await post(io, `${auth}/device/code`, { client_id: TUI_CLIENT_ID });
  const deviceCode = text(asked.body.device_code);
  const userCode = text(asked.body.user_code);
  if (asked.status !== 200 || !deviceCode || !userCode)
    throw new Error(
      `${site} gave no sign-in code (${asked.status}${text(asked.body.error_description) ? `: ${text(asked.body.error_description)}` : ''}). Is it the site's address, and does it have the terminal sign-in?`,
    );
  // The page is on the site typed, whatever the answer says: an answer cannot send the person to approve a code somewhere else.
  const page = `${site}/device?user_code=${encodeURIComponent(userCode)}`;
  io.say(`To sign in, open this page in a browser where you are signed in to the site:`);
  io.say(`  ${page}`);
  io.say(`and approve it if it shows this code:  ${shown(userCode)}`);
  io.say('Waiting for you to approve it (Ctrl+C gives up)…');
  io.open(page);

  let wait = Math.max(1, Number(asked.body.interval) || 5) * 1000;
  const until = Date.now() + Math.max(60, Number(asked.body.expires_in) || 600) * 1000;
  for (;;) {
    await io.sleep(wait);
    const got = await post(io, `${auth}/device/token`, {
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      device_code: deviceCode,
      client_id: TUI_CLIENT_ID,
    });
    const token = text(got.body.access_token);
    if (got.status === 200 && token) {
      const me = await whoIs(site, token, io);
      return { site, token, ...me };
    }
    const why = text(got.body.error);
    if (why === 'authorization_pending') {
      if (Date.now() > until) throw new Error('The code ran out before it was approved. Run pnpm tui login again.');
      continue;
    }
    if (why === 'slow_down') {
      wait += 5000; // the rule of RFC 8628
      continue;
    }
    if (why === 'access_denied') throw new Error('The sign-in was refused on the page.');
    if (why === 'expired_token') throw new Error('The code ran out before it was approved. Run pnpm tui login again.');
    throw new Error(`The sign-in failed (${got.status}${why ? `: ${why}` : ''}).`);
  }
}

// Who the session belongs to, as the API says it: the proof that the token works through the site.
async function whoIs(site: string, token: string, io: Io): Promise<{ email: string; role: string }> {
  const res = await io.fetch(`${site}/api/me`, {
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(30_000),
  });
  const me = (await res.json().catch(() => null)) as { email?: unknown; role?: unknown } | null;
  if (!res.ok || !me) throw new Error(`Signed in, but the site does not know the session (${res.status} on /api/me).`);
  return { email: text(me.email), role: text(me.role) };
}

// Ends the session on the site. Whether that worked: the stored sign-in is forgotten either way, but an ended session cannot be used by
// whoever has a copy of the token.
export async function signOut(login: { site: string; token: string }, io: Pick<Io, 'fetch'>): Promise<boolean> {
  try {
    const res = await io.fetch(`${login.site}/api/auth/sign-out`, {
      method: 'POST',
      headers: { authorization: `Bearer ${login.token}`, 'content-type': 'application/json' },
      body: '{}',
      signal: AbortSignal.timeout(30_000),
    });
    return res.ok;
  } catch {
    return false;
  }
}
