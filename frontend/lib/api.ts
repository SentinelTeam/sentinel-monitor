// The reading pages get everything from the reading API (api/, `pnpm api:dev`), never from the database.
// Shapes come from api/schemas.ts; the API checks its responses against it before sending them.
import type {
  AnalysisSettings,
  AnalysisUsage,
  ApiUser,
  CountryLeadsResponse,
  Digest,
  DigestKept,
  DigestSummary,
  ForecastQuestionsResponse,
  MapCountryResponse,
  MapResponse,
  TrendsResponse,
  ChanNewResponse,
  PossiblyNewResponse,
  TwitterAccount,
  Lookup,
  LookupSummary,
  Research,
  ResearchSummary,
  TwitterAsk,
  TwitterAskSummary,
  TwitterList,
  WeeklyDigest,
  WeeklyDigestSummary,
  ForecastEvaluationResponse,
  ForecastModelsResponse,
} from '../../api/schemas';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { authDisabled } from './authMode';

const API_URL = process.env.API_URL ?? 'http://127.0.0.1:3006';

// The daily reports of items: one entry per date, newest first.
export async function getDigestList(): Promise<DigestSummary[]> {
  const res = await call('/digests');
  if (!res.ok) throw new Error(`reading API: ${res.status} ${await errorOf(res)}`);
  return (await res.json()).digests;
}

// One report: a date (YYYY-MM-DD) or "latest". Null when there is none.
export async function getDigest(date: string): Promise<Digest | null> {
  const res = await call(`/digests/${date}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`reading API: ${res.status} ${await errorOf(res)}`);
  return res.json();
}

// The items kept in the day of one report that the report left out (it takes only the most important of the day), with the date of
// the report they belong to. They are an extra of the page that reads the digest by source: when they cannot be read, there are none.
export async function getDigestKept(date: string): Promise<DigestKept | null> {
  try {
    const res = await call(`/digests/${date}/kept`);
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

// The weekly reports (made from the daily ones): one entry per week, newest first.
export async function getWeeklyList(topic?: string): Promise<WeeklyDigestSummary[]> {
  const res = await call(`/weekly-digests${topic ? `?topic=${topic}` : ''}`);
  if (!res.ok) throw new Error(`reading API: ${res.status} ${await errorOf(res)}`);
  return (await res.json()).digests;
}

// One weekly report: the date of the week's last day (YYYY-MM-DD) or "latest"; `topic` for the weekly about a topic ("ai"). Null when there is none.
export async function getWeekly(date: string, topic?: string): Promise<WeeklyDigest | null> {
  const res = await call(`/weekly-digests/${date}${topic ? `?topic=${topic}` : ''}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`reading API: ${res.status} ${await errorOf(res)}`);
  return res.json();
}

// The Twitter accounts and lists we follow (the settings page). Changes go through the browser, by the proxy in app/api (lib/forward.ts).
export async function getTwitterAccounts(): Promise<TwitterAccount[]> {
  const res = await call('/twitter/accounts');
  if (!res.ok) throw new Error(`reading API: ${res.status} ${await errorOf(res)}`);
  return (await res.json()).accounts;
}

export async function getTwitterLists(): Promise<TwitterList[]> {
  const res = await call('/twitter/lists');
  if (!res.ok) throw new Error(`reading API: ${res.status} ${await errorOf(res)}`);
  return (await res.json()).lists;
}

// The asks made over the tweets of a list (Research's third tab), newest first; and one of them, or null when there is none with that id.
export async function getTwitterAsks(): Promise<TwitterAskSummary[]> {
  const res = await call('/twitter/asks');
  if (!res.ok) throw new Error(`reading API: ${res.status} ${await errorOf(res)}`);
  return (await res.json()).asks;
}

export async function getTwitterAsk(id: number): Promise<TwitterAsk | null> {
  const res = await call(`/twitter/asks/${id}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`reading API: ${res.status} ${await errorOf(res)}`);
  return res.json();
}

// The event lookups (Research's Quick lookup tab), newest first; and one of them, or null when there is none with that id.
export async function getLookups(): Promise<LookupSummary[]> {
  const res = await call('/lookups');
  if (!res.ok) throw new Error(`reading API: ${res.status} ${await errorOf(res)}`);
  return (await res.json()).lookups;
}

// The research runs (Research's main tab), newest first; and one of them with its trace and report, or null when there is none with that id.
export async function getResearchRuns(): Promise<ResearchSummary[]> {
  const res = await call('/research');
  if (!res.ok) throw new Error(`reading API: ${res.status} ${await errorOf(res)}`);
  return (await res.json()).runs;
}
export async function getResearch(id: number): Promise<Research | null> {
  const res = await call(`/research/${id}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`reading API: ${res.status} ${await errorOf(res)}`);
  return res.json();
}
export async function getLookup(id: number): Promise<Lookup | null> {
  const res = await call(`/lookups/${id}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`reading API: ${res.status} ${await errorOf(res)}`);
  return res.json();
}

// Every read of the pages goes through here, with the cookie of the person who asked: the API reads it, and refuses a request that has none
// (a 401), so a page that forgot to check still shows nothing. A person who is not signed in goes to the login.
// The map: the countries the items of the last `days` days are about, and the top items of one of them. Open to anyone, like the Digest.
export async function getMap(days: number): Promise<MapResponse> {
  const res = await call(`/map?days=${days}`);
  if (!res.ok) throw new Error(`reading API: ${res.status} ${await errorOf(res)}`);
  return res.json();
}

export async function getMapCountry(code: string, days: number, place?: string | null): Promise<MapCountryResponse> {
  const res = await call(`/map/${code}?days=${days}${place ? `&place=${encodeURIComponent(place)}` : ''}`);
  if (!res.ok) throw new Error(`reading API: ${res.status} ${await errorOf(res)}`);
  return res.json();
}

// The trends: the kept items of each topic, week by week, for the last weeks that are over. Open to anyone, like the Digest.
export async function getTrends(): Promise<TrendsResponse> {
  const res = await call('/trends');
  if (!res.ok) throw new Error(`reading API: ${res.status} ${await errorOf(res)}`);
  return res.json();
}

// The kept items that nothing earlier resembles, for the last `days` days. Open to anyone; a person signed in gets their own answers back.
export async function getPossiblyNew(q: {
  days: number;
  kind?: string;
  source?: string;
  limit?: number;
}): Promise<PossiblyNewResponse> {
  const params = new URLSearchParams({ days: String(q.days), limit: String(q.limit ?? 50) });
  if (q.kind) params.set('kind', q.kind);
  if (q.source) params.set('source', q.source);
  const res = await call(`/possibly-new?${params}`);
  if (!res.ok) throw new Error(`reading API: ${res.status} ${await errorOf(res)}`);
  return res.json();
}

// What people in each country talk about that the daily report does not have yet, for one UTC day (the latest with any, when none is given).
// Analysts and above (the API refuses anyone else).
export async function getCountryLeads(date?: string): Promise<CountryLeadsResponse> {
  const res = await call(`/country-leads${date ? `?date=${date}` : ''}`);
  if (!res.ok) throw new Error(`reading API: ${res.status} ${await errorOf(res)}`);
  return res.json();
}

// The forecasting questions written from a weekly digest: `week` is the digest's last day; without it, the latest week that has questions.
// `review`: every question the job wrote, unmarked, to rate (analysts and above; the API refuses anyone else).
export async function getForecastQuestions(week?: string, review = false): Promise<ForecastQuestionsResponse> {
  const query = [week && `week=${week}`, review && 'review=1'].filter(Boolean).join('&');
  const res = await call(`/forecast-questions${query ? `?${query}` : ''}`);
  if (!res.ok) throw new Error(`reading API: ${res.status} ${await errorOf(res)}`);
  return res.json();
}

// The first posts of 4chan threads that nothing earlier resembles, unrated. Analysts and above (the API refuses anyone else).
export async function getChanNew(q: { days: number; board?: string; limit?: number }): Promise<ChanNewResponse> {
  const params = new URLSearchParams({ days: String(q.days), limit: String(q.limit ?? 50) });
  if (q.board) params.set('board', q.board);
  const res = await call(`/possibly-new-chan?${params}`);
  if (!res.ok) throw new Error(`reading API: ${res.status} ${await errorOf(res)}`);
  return res.json();
}

// The people who have signed in, with their roles (the Users screen: administrators only).
export async function getUsers(): Promise<ApiUser[]> {
  const res = await call('/users');
  if (!res.ok) throw new Error(`reading API: ${res.status} ${await errorOf(res)}`);
  return (await res.json()).users;
}

// What the analysis runs with now (Settings → Analysis: administrators only).
export async function getAnalysisSettings(): Promise<AnalysisSettings> {
  const res = await call('/analysis-settings');
  if (!res.ok) throw new Error(`reading API: ${res.status} ${await errorOf(res)}`);
  return res.json();
}

// What each kind of item cost and yielded over the last days (the first call waits for the count, about 12 s).
export async function getAnalysisUsage(): Promise<AnalysisUsage> {
  const res = await call('/analysis-settings/usage');
  if (!res.ok) throw new Error(`reading API: ${res.status} ${await errorOf(res)}`);
  return res.json();
}

async function call(path: string): Promise<Response> {
  const cookie = (await headers()).get('cookie');
  let res: Response;
  try {
    res = await fetch(API_URL + path, { cache: 'no-store', headers: cookie ? { cookie } : {} });
  } catch (err) {
    throw new Error(
      `can't reach the reading API at ${API_URL} (is it running? pnpm api:dev): ${(err as Error).message}`,
      { cause: err },
    );
  }
  if (res.status === 401 && !authDisabled()) redirect('/login');
  if (res.status === 403 && !authDisabled()) redirect('/no-access'); // the person's role is not enough for this page
  return res;
}

async function errorOf(res: Response): Promise<string> {
  const body = await res.json().catch(() => null);
  return body?.error ?? res.statusText;
}

// Models available for the forecast performance page.
export async function getForecastModels(): Promise<ForecastModelsResponse> {
  const res = await call('/forecast-questions/models');

  if (!res.ok) throw new Error(`reading API: ${res.status} ${await errorOf(res)}`);

  return res.json();
}

// Forecast scores for the selected model, dates and questions.
export async function getForecastScores(
  model: string,
  filters: {
    startDate?: string;
    endDate?: string;
  } = {},
): Promise<ForecastEvaluationResponse> {
  const params = new URLSearchParams({ model });

  if (filters.startDate) params.set('startDate', filters.startDate);

  if (filters.endDate) params.set('endDate', filters.endDate);

  const res = await call(`/forecast-questions/scores?${params}`);

  if (!res.ok) throw new Error(`reading API: ${res.status} ${await errorOf(res)}`);

  return res.json();
}
