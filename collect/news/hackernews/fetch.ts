// Ask Algolia for the stories of the last `lookbackHours` with at least `minPoints`, oldest page last.
import { HN_CONFIG } from './config';
import type { HnHit, HnSearchResponse } from './types';

export function searchUrl(now: Date, page: number): string {
  const since = Math.floor(now.getTime() / 1000) - HN_CONFIG.lookbackHours * 3600;
  const params = new URLSearchParams({
    tags: 'story',
    numericFilters: `points>=${HN_CONFIG.minPoints},created_at_i>${since}`,
    hitsPerPage: String(HN_CONFIG.pageSize),
    page: String(page),
  });
  return `${HN_CONFIG.apiUrl}?${params}`;
}

// Throws on a bad status or an answer that is not a search response.
export async function fetchStories(now: Date): Promise<HnHit[]> {
  const hits: HnHit[] = [];
  for (let page = 0; page < HN_CONFIG.maxPages; page++) {
    const res = await fetch(searchUrl(now, page), { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`HN search: HTTP ${res.status}`);
    const body = (await res.json()) as HnSearchResponse;
    if (!Array.isArray(body.hits)) throw new Error('HN search: no hits array in the answer');
    hits.push(...body.hits);
    if (page + 1 >= body.nbPages) break;
  }
  return hits;
}
