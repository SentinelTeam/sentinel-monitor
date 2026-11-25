// Loads a screen: asks the reading API (api/app.ts) and turns the answer into rows (rows.ts).
//   SENTINEL_API      where the API is. Default http://127.0.0.1:3006 (pnpm api:dev). It has to be the API itself: the site's /api passes
//                     on only the calls its pages make from the browser (frontend/lib/forward.ts), not the reads the TUI makes.
//   SENTINEL_COOKIE   the Cookie header of a signed-in browser, should a screen answer 401: what the TUI shows is open to anyone today.
import type {
  Digest,
  DigestSummary,
  MapCountryResponse,
  MapResponse,
  PossiblyNewResponse,
  WeeklyDigest,
  WeeklyDigestSummary,
} from '../api/contract';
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

export function apiGet(env: Record<string, string | undefined> = process.env): Get {
  const base = (env.SENTINEL_API ?? 'http://127.0.0.1:3006').replace(/\/+$/, '');
  const cookie = env.SENTINEL_COOKIE;
  return async <T>(path: string): Promise<T> => {
    let res: Response;
    try {
      res = await fetch(base + path, {
        headers: cookie ? { cookie } : {},
        signal: AbortSignal.timeout(60_000),
      });
    } catch (err) {
      const why = err instanceof Error && err.name === 'TimeoutError' ? 'no answer in 60 s' : 'cannot connect';
      throw new Error(`${why}: ${base} (start the API with pnpm api:dev, or set SENTINEL_API)`, { cause: err });
    }
    const body: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      const said = (body as { error?: unknown } | null)?.error;
      const hint =
        res.status === 401 || res.status === 403 ? ' (set SENTINEL_COOKIE to the cookie of a signed-in browser)' : '';
      throw new Error(`${res.status}: ${typeof said === 'string' ? said : res.statusText}${hint}`);
    }
    return body as T;
  };
}

export interface Loaded {
  heading: string;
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

export async function load(view: View, get: Get): Promise<Loaded> {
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
        heading: `Daily digest ${digest.date} · ${rows.length} items in ${digest.report.counts.points} points`,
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
        get<WeeklyDigest>(`/weekly-digests/${encodeURIComponent(view.date)}${topic}`),
      ]);
      const rows = weeklyRows(weekly);
      const { older, newer } = neighbours(
        list.digests.map((d) => d.weekEnd),
        weekly.weekEnd,
      );
      return {
        heading: `Weekly digest${view.topic ? ` (${view.topic})` : ''}, week ending ${weekly.weekEnd} · ${weekly.report.counts.storylines} storylines from ${weekly.report.counts.days} days`,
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
        brief: null,
        ...periods(view),
      };
    }
    case 'country': {
      const country = await get<MapCountryResponse>(`/map/${encodeURIComponent(view.code)}?days=${view.days}`);
      return {
        heading: `${country.name}, last ${view.days} days · its top ${country.items.length} items`,
        rows: countryItemRows(country),
        brief: null,
        ...periods(view),
      };
    }
    case 'new': {
      const found = await get<PossiblyNewResponse>(`/possibly-new?days=${view.days}&limit=200`);
      return {
        heading: `Possibly new, last ${view.days} days · ${found.items.length} items rated ${found.minImportance}+ that nothing earlier resembles`,
        rows: possiblyNewRows(found),
        brief: null,
        ...periods(view),
      };
    }
  }
}
