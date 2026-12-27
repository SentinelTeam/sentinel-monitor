// Loads a screen: asks the reading API (api/app.ts) and turns the answer into rows (rows.ts).
// Where the API is (whereFrom):
//   SENTINEL_API      set: that address, as it is. On a developer's machine http://127.0.0.1:3006 (pnpm api:dev), on the server through an
//                     ssh tunnel. SENTINEL_COOKIE, the Cookie header of a signed-in browser, goes with it when a screen needs a person.
//   signed in         (pnpm tui login <site>, tui/login.ts): the site's /api, with the session of the terminal as a bearer token.
//   neither           http://127.0.0.1:3006.
import type {
  Digest,
  DigestSummary,
  MapCountryResponse,
  MapResponse,
  MeResponse,
  PossiblyNewResponse,
  ReaderAction,
  WeeklyDigest,
  WeeklyDigestSummary,
} from '../api/schemas';
import type { Period } from '../frontend/reader/marked';
import {
  countryItemRows,
  countryRows,
  dailyBrief,
  dailyRows,
  possiblyNewRows,
  weeklyBrief,
  weeklyRows,
  type Page,
  type Row,
  type View,
} from './rows';

export type Get = <T>(path: string) => Promise<T>;

// Where the requests go, and what says who is asking.
export interface Where {
  base: string; // what a path like /digests is added to
  cookie?: string;
  token?: string; // the session of a terminal that signed in
  site?: string; // the site signed in to, for the message when the session has run out
}

export function whereFrom(
  env: Record<string, string | undefined>,
  login: { site: string; token: string } | null,
): Where {
  if (env.SENTINEL_API) return { base: env.SENTINEL_API.replace(/\/+$/, ''), cookie: env.SENTINEL_COOKIE || undefined };
  if (login) return { base: `${login.site}/api`, token: login.token, site: login.site };
  return { base: 'http://127.0.0.1:3006', cookie: env.SENTINEL_COOKIE || undefined };
}

export function apiGet(where: Where, doFetch: typeof fetch = fetch): Get {
  const { base, cookie, token } = where;
  return async <T>(path: string): Promise<T> => {
    let res: Response;
    try {
      res = await doFetch(base + path, {
        headers: { ...(cookie && { cookie }), ...(token && { authorization: `Bearer ${token}` }) },
        signal: AbortSignal.timeout(60_000),
      });
    } catch (err) {
      const why = err instanceof Error && err.name === 'TimeoutError' ? 'no answer in 60 s' : 'cannot connect';
      const hint = where.site
        ? 'is the site up?'
        : 'start the API with pnpm api:dev, set SENTINEL_API, or pnpm tui login <site>';
      throw new Error(`${why}: ${base} (${hint})`, { cause: err });
    }
    const body: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      const said = (body as { error?: unknown } | null)?.error;
      const hint =
        res.status === 401
          ? where.site
            ? ` (the sign-in has run out or was ended: pnpm tui login ${where.site})`
            : ' (this needs a person: pnpm tui login <site>, or SENTINEL_COOKIE with the cookie of a signed-in browser)'
          : '';
      throw new Error(`${res.status}: ${typeof said === 'string' ? said : res.statusText}${hint}`);
    }
    return body as T;
  };
}

// Who the API takes the terminal for (GET /me): the email, or null when nobody is signed in or the API cannot be reached.
export async function whoAmI(get: Get): Promise<string | null> {
  try {
    return (await get<MeResponse>('/me')).email || null;
  } catch {
    return null;
  }
}

// Reports what the person did with a point or a storyline (POST /reader-actions), as the pages do. Nothing waits for it and nothing is
// said when it fails: the mark, the copy or the file is already made.
export function apiRecord(where: Where, doFetch: typeof fetch = fetch): (actions: ReaderAction[]) => void {
  const { base, cookie, token } = where;
  const send = (actions: ReaderAction[]) =>
    void doFetch(`${base}/reader-actions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(cookie && { cookie }),
        ...(token && { authorization: `Bearer ${token}` }),
      },
      body: JSON.stringify({ client: 'tui', actions }),
      signal: AbortSignal.timeout(60_000),
    }).catch(() => {});
  // The API takes at most AT_ONCE actions in a request: a long page read with Shift+X goes in several.
  return (actions) => {
    for (let i = 0; i < actions.length; i += AT_ONCE) send(actions.slice(i, i + AT_ONCE));
  };
}
const AT_ONCE = 200; // ReaderActionsBody, api/reader-actions/schemas.ts

export interface Loaded {
  heading: string;
  period: Period; // the days on screen: the day of Daily, the week of Weekly, the last days of the others. Shift+Y copies the marked of it
  rows: Row[];
  brief: Page | null; // the report's own summary, where there is one
  older: View | null; // what , goes to: the day or week before, or a shorter period
  newer: View | null; // what . goes to
}

const PERIODS = [1, 3, 7, 14, 30]; // days: what , and . step through on the screens that take a period
function periods<V extends { days: number }>(view: V): { older: V | null; newer: V | null } {
  const at = PERIODS.indexOf(view.days);
  const shorter = PERIODS[at - 1];
  const longer = PERIODS[at + 1];
  return {
    older: shorter ? { ...view, days: shorter } : null,
    newer: longer ? { ...view, days: longer } : null,
  };
}

// The dates of a list are newest first: the one after is older.
function neighbours(dates: string[], date: string): { older: string | null; newer: string | null } {
  const at = dates.indexOf(date);
  if (at < 0) return { older: null, newer: null };
  return { older: dates[at + 1] ?? null, newer: dates[at - 1] ?? null };
}

const addDays = (date: string, n: number): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const WEEK_DAYS = 7; // a weekly covers the 7 dates ending on its weekEnd (analyze/steps/weekly.ts, weekEndingOn)

// `today` (YYYY-MM-DD) is the last day of the screens that show the last so many days.
export async function load(view: View, get: Get, today = new Date().toISOString().slice(0, 10)): Promise<Loaded> {
  const lastDays = (days: number): Period => ({ first: addDays(today, 1 - days), last: today });
  switch (view.tab) {
    case 'daily': {
      const [list, digest] = await Promise.all([
        get<{ digests: DigestSummary[] }>('/digests'),
        get<Digest>(`/digests/${encodeURIComponent(view.date)}`),
      ]);
      const rows = dailyRows(digest);
      const { older, newer } = neighbours(
        list.digests.map((d) => d.date),
        digest.date,
      );
      return {
        heading: `Daily digest ${digest.date} · ${rows.filter((r) => r.id.startsWith('i')).length} items in ${digest.report.counts.points} points`,
        period: { first: digest.date, last: digest.date },
        rows,
        brief: dailyBrief(digest),
        older: older ? { tab: 'daily', date: older } : null,
        newer: newer ? { tab: 'daily', date: newer } : null,
      };
    }
    case 'weekly': {
      const topic = view.topic ? `?topic=${encodeURIComponent(view.topic)}` : '';
      const [list, weekly] = await Promise.all([
        get<{ digests: WeeklyDigestSummary[] }>(`/weekly-digests${topic}`),
        // With the blocks of similar storylines, which the list is ordered by (rows.ts).
        get<WeeklyDigest>(`/weekly-digests/${encodeURIComponent(view.date)}${topic ? `${topic}&` : '?'}clusters=1`),
      ]);
      const rows = weeklyRows(weekly);
      const { older, newer } = neighbours(
        list.digests.map((d) => d.weekEnd),
        weekly.weekEnd,
      );
      return {
        heading: `Weekly digest${view.topic ? ` (${view.topic})` : ''}, week ending ${weekly.weekEnd} · ${weekly.report.counts.storylines} storylines from ${weekly.report.counts.days} days`,
        period: { first: addDays(weekly.weekEnd, 1 - WEEK_DAYS), last: weekly.weekEnd },
        rows,
        brief: weeklyBrief(weekly),
        older: older ? { ...view, date: older } : null,
        newer: newer ? { ...view, date: newer } : null,
      };
    }
    case 'countries': {
      const map = await get<MapResponse>(`/map?days=${view.days}`);
      return {
        heading: `Countries, last ${view.days} days · ${map.countries.length} with items · critical: ${map.criticalSources} sources rating 9–10 in ${map.criticalDays} days`,
        rows: countryRows(map),
        period: lastDays(view.days),
        brief: null,
        ...periods(view),
      };
    }
    case 'country': {
      const country = await get<MapCountryResponse>(`/map/${encodeURIComponent(view.code)}?days=${view.days}`);
      return {
        heading: `${country.name}, last ${view.days} days · its top ${country.items.length} items`,
        rows: countryItemRows(country),
        period: lastDays(view.days),
        brief: null,
        ...periods(view),
      };
    }
    case 'new': {
      const found = await get<PossiblyNewResponse>(`/possibly-new?days=${view.days}&limit=200`);
      return {
        heading: `Possibly new, last ${view.days} days · ${found.items.length} items rated ${found.minImportance}+ that nothing earlier resembles`,
        rows: possiblyNewRows(found),
        period: lastDays(view.days),
        brief: null,
        ...periods(view),
      };
    }
  }
}
