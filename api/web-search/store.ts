// Where the results of GET /web-search come from: Brave Search (analyze/lib/brave.ts), with the server's BRAVE_KEY. Every search that
// answers is written to the spend table as the analysis writes its own, so the daily figure and Settings → Analysis see it.
import { WEB_SEARCH_USD } from '../../analyze/config';
import { braveSearch, type WebResult } from '../../analyze/lib/brave';
import { recordSpend } from '../../analyze/lib/spend';

export const WEB_SEARCH_RESULTS = 10;

export interface WebSearchStore {
  available(): boolean; // false: this server has no key, and the route says so
  search(query: string): Promise<WebResult[]>;
}

export const noWebSearch: WebSearchStore = { available: () => false, search: async () => [] };

export const braveWebSearch: WebSearchStore = {
  available: () => !!process.env.BRAVE_KEY,
  search: async (query) => {
    const results = await braveSearch(query, WEB_SEARCH_RESULTS);
    await recordSpend('web-search', 'web')({ costUsd: WEB_SEARCH_USD, inputTokens: 0, outputTokens: 0 });
    return results;
  },
};
