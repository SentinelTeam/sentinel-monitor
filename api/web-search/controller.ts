// What GET /web-search does: it checks the query, asks the store and checks the answer against its schema. The address is in routes.ts.
import type { Request, Response } from 'express';
import { z } from 'zod';
import { badRequest } from '../lib/http';
import { WebSearchResponse } from './schemas';
import type { WebSearchStore } from './store';

const WebSearchQuery = z.object({ q: z.string().trim().min(1).max(400) });

const hostOf = (url: string) => new URL(url).hostname.replace(/^www\./, '');

export function webSearchController(store: WebSearchStore) {
  return {
    search: async (req: Request, res: Response) => {
      const query = WebSearchQuery.safeParse(req.query);
      if (!query.success) return badRequest(res, z.prettifyError(query.error));
      if (!store.available())
        return void res.status(503).json({ error: 'the web search is off on this server: BRAVE_KEY is not set' });
      let found;
      try {
        found = await store.search(query.data.q);
      } catch (err) {
        // The search service's own failure (its network, its limits, the key refused): said as it is, it holds nothing of ours.
        console.error('GET /web-search: the search failed:', err);
        return void res.status(502).json({ error: 'the web search did not answer, try again' });
      }
      res.json(
        WebSearchResponse.parse({ query: query.data.q, results: found.map((r) => ({ ...r, host: hostOf(r.url) })) }),
      );
    },
  };
}
