// What a person may do once the API knows who they are. The API is the one place that decides: the pages' server only forwards the
// cookie. Everything needs a person signed in, except what app.ts opens on purpose (/health and Better Auth's own routes) and what a person who is
// not signed in may read: what a reader reads (openToAnyone).
import { atLeast, type Role } from './roles';

export interface Me {
  email: string;
  name: string;
  role: Role; // reader, analyst or admin (api/auth/roles.ts)
}

// Turns the headers of a request (its cookie) into a person, or nobody.
export type Authenticate = (headers: Headers) => Promise<Me | null>;

export type Verdict = 'ok' | 401 | 403;

// The least role that may make a request, or null when nobody may (a change that nobody has opened). `path` is the path of the request,
// without its query: /twitter/accounts/Alice. Reading is by page:
//   reader   reporting what they marked or exported (POST /reader-actions), who is asking (/me), the Digest and the Weekly (the digests, the weekly digests, the forecasting questions written from the weekly), the Map and Possibly
//            new (/possibly-new, read only)
//   analyst  the web search for a better source (/web-search), Browse (/items), Countries (/country-leads: what commenters say, not yet checked) and 4chan's unrated list in Possibly new (/possibly-new-chan, raw text), Research (/twitter/asks, /lookups and /research: read, start, cancel) and the lists of Twitter accounts, which the pickers of Browse and Tweet lists need
//   admin    Settings (the Twitter accounts, and changing the lists) and the Users screen (/users), and what the analysis runs with (/analysis-settings, /models)
// Anything else that changes something is refused, so a new kind of change is closed until someone opens it here.
export function requiredRole(method: string, path: string): Role | null {
  const read = method === 'GET' || method === 'HEAD';
  const [area, what] = path.split('/').filter(Boolean);
  if (area === 'users' || area === 'analysis-settings' || area === 'models') return 'admin';
  if (area === 'twitter') {
    if (what === 'asks') return 'analyst';
    if (what === 'accounts') return 'admin';
    if (what === 'lists') return read ? 'analyst' : 'admin';
  }
  if (area === 'lookups') return 'analyst'; // Research's quick lookup: read, start, cancel
  if (area === 'forecast-questions' && !read) return 'analyst'; // rating a question; reading them is a reader's, below
  if (area === 'web-search') return read ? 'analyst' : null; // a search by hand for a better source: each one is billed to the server's key
  if (area === 'reader-actions' && !read) return 'reader'; // marking, copying, downloading or drawing a point: anyone signed in, and it is recorded
  if (area === 'research') return 'analyst'; // Research's runs: read, start, cancel (a run costs cents; the daily cap and the limit of runs at once bound it)
  if (!read) return null;
  if (area === 'items' || area === 'possibly-new-chan' || area === 'country-leads') return 'analyst';
  return 'reader'; // /me, the digests, the map, the trends, possibly new; and whatever does not exist, which will answer 404
}

// What a person who is not signed in may read: what a reader reads (the Digest, the Weekly, the Map, the Trends and Possibly new), listed by name so that /me and a page that
// does not exist still answer 401, as they say nothing about the site to a stranger.
const OPEN_AREAS = ['digests', 'weekly-digests', 'forecast-questions', 'map', 'trends', 'possibly-new'];
export function openToAnyone(method: string, path: string): boolean {
  const [area] = path.split('/').filter(Boolean);
  return (method === 'GET' || method === 'HEAD') && area !== undefined && OPEN_AREAS.includes(area);
}

export function authorize(me: Me | null, method: string, path: string): Verdict {
  if (!me) return openToAnyone(method, path) ? 'ok' : 401;
  const minimum = requiredRole(method, path);
  return minimum && atLeast(me.role, minimum) ? 'ok' : 403;
}

// What to tell a person who is refused.
export function refusal(method: string, path: string): string {
  const minimum = requiredRole(method, path);
  if (minimum === 'admin') return 'only an administrator can do this';
  if (minimum === 'analyst') return 'this needs the analyst role';
  return 'not allowed';
}

// A change made from a browser carries an Origin. It must be one of ours: a form on another site cannot get a person's cookie to make a
// change here (the cookie is SameSite=Lax as well; this is the second lock). No Origin means not a browser (a CLI, curl): allowed, since
// it has no cookie of a person to abuse unless the person gave it.
export function originAllowed(origin: string | undefined, allowed: string[]): boolean {
  if (!origin) return true;
  return allowed.includes(origin);
}

// For a developer's machine with the login off and for tests that do not care about the login: everyone is an administrator.
export const everyone: Authenticate = async () => ({ email: 'dev@localhost', name: 'Developer', role: 'admin' });
