// Brave Search, the web search API (https://api.search.brave.com). One query gives the top results. The key is BRAVE_KEY in .env;
// without it nothing here is called (see analyze/steps/originals.ts). Costs about $5 per 1,000 searches (2026-10).
import { ORIGINALS } from '../config';

export type WebResult = { title: string; url: string; description: string };

// What a search returns, replaceable so tests need no network. `freshness` keeps only the pages of the past day (pd), week (pw) or
// month (pm), by the date Brave has for each.
export type Freshness = 'pd' | 'pw' | 'pm';
export type Search = (query: string, count?: number, opts?: { freshness?: Freshness }) => Promise<WebResult[]>;

const plain = (s: string | undefined) =>
  (s ?? '')
    .replace(/<[^>]*>/g, '') // Brave marks the matched words with <strong>
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();

export const braveSearch: Search = async (query, count = ORIGINALS.results, opts = {}) => {
  const key = process.env.BRAVE_KEY;
  if (!key) throw new Error('BRAVE_KEY is not set');
  const res = await fetch(
    `https://api.search.brave.com/res/v1/web/search?${new URLSearchParams({ q: query, count: String(count), result_filter: 'web', ...(opts.freshness && { freshness: opts.freshness }) })}`,
    { headers: { accept: 'application/json', 'x-subscription-token': key }, signal: AbortSignal.timeout(15_000) },
  );
  if (!res.ok) throw new Error(`Brave ${res.status}: ${(await res.text()).slice(0, 150)}`);
  const body = (await res.json()) as { web?: { results?: { title?: string; url?: string; description?: string }[] } };
  return (body.web?.results ?? [])
    .filter((r) => r.url && /^https?:\/\//.test(r.url))
    .map((r) => ({ title: plain(r.title), url: r.url!, description: plain(r.description) }))
    .slice(0, count);
};
