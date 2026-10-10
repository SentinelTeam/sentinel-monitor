// The reading pages get everything from the reading API (api/, `pnpm api:dev`), never from the database.
// Shapes come from api/contract.ts; the API checks its responses against it before sending them.
import type { Digest, DigestSummary, Period, Report, StoryDetail, WeeklyDigest, WeeklyDigestSummary } from '../../api/contract';

const API_URL = process.env.API_URL ?? 'http://127.0.0.1:3006';

export interface ReportQuery {
  date?: string;
  tag?: string;
  weak?: boolean;
}

export async function getReport(period: Period, q: ReportQuery): Promise<Report> {
  const params = new URLSearchParams();
  if (q.date) params.set('date', q.date);
  if (q.tag) params.set('tag', q.tag);
  if (q.weak) params.set('weak', '1');
  const res = await call(`/reports/${period}?${params}`);
  if (!res.ok) throw new Error(`reading API: ${res.status} ${await errorOf(res)}`);
  return res.json();
}

export async function getStory(id: number): Promise<StoryDetail | null> {
  const res = await call(`/stories/${id}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`reading API: ${res.status} ${await errorOf(res)}`);
  return res.json();
}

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

async function call(path: string): Promise<Response> {
  try {
    return await fetch(API_URL + path, { cache: 'no-store' });
  } catch (err) {
    throw new Error(`can't reach the reading API at ${API_URL} (is it running? pnpm api:dev): ${(err as Error).message}`);
  }
}

async function errorOf(res: Response): Promise<string> {
  const body = await res.json().catch(() => null);
  return body?.error ?? res.statusText;
}
