// Read the wikitext of one day page, through the MediaWiki API.
import { WIKINEWS_CONFIG } from './config';

export const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

// "Portal:Current_events/2026_October_9": the month in English, the day without a leading zero.
export function pageTitle(day: Date): string {
  return `Portal:Current_events/${day.getUTCFullYear()}_${MONTHS[day.getUTCMonth()]}_${day.getUTCDate()}`;
}

export const dayKey = (day: Date) => day.toISOString().slice(0, 10);

// Today (UTC) and the days before it.
export function recentDays(now: Date, count: number): Date[] {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Array.from({ length: count }, (_, i) => new Date(today - i * 86_400_000));
}

export function parseUrl(day: Date): string {
  const params = new URLSearchParams({
    action: 'parse',
    page: pageTitle(day),
    prop: 'wikitext',
    format: 'json',
    formatversion: '2',
  });
  return `${WIKINEWS_CONFIG.apiUrl}?${params}`;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// The page's wikitext, or null when the page does not exist yet (a new day's page may be created late).
// Throws on a bad status or any other error.
export async function fetchDay(day: Date): Promise<string | null> {
  const res = await fetch(parseUrl(day), {
    headers: { 'User-Agent': WIKINEWS_CONFIG.userAgent },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`Wikipedia API: HTTP ${res.status}`);
  const body = (await res.json()) as { parse?: { wikitext?: string }; error?: { code?: string; info?: string } };
  if (body.error?.code === 'missingtitle') return null;
  if (body.error) throw new Error(`Wikipedia API: ${body.error.code}: ${body.error.info}`);
  if (typeof body.parse?.wikitext !== 'string') throw new Error('Wikipedia API: no wikitext in the answer');
  return body.parse.wikitext;
}

// The newest days first, with a pause between requests. A day that fails is thrown only after the others were read.
export async function fetchDays(now: Date, count: number): Promise<{ day: string; wikitext: string }[]> {
  const out: { day: string; wikitext: string }[] = [];
  let failure: Error | undefined;
  for (const [i, day] of recentDays(now, count).entries()) {
    if (i > 0) await sleep(WIKINEWS_CONFIG.delayBetweenRequestsMs);
    try {
      const wikitext = await fetchDay(day);
      if (wikitext) out.push({ day: dayKey(day), wikitext });
    } catch (e) {
      failure ??= e as Error;
    }
  }
  if (failure && out.length === 0) throw failure;
  if (failure) console.error('Wikipedia current events: one day failed:', failure.message);
  return out;
}
