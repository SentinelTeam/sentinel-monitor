// The shape of GET /web-search.
import { z } from 'zod';

export const WebSearchResult = z.strictObject({
  title: z.string(),
  url: z.string(),
  host: z.string(), // reuters.com: the site of the result, without www.
  description: z.string(),
});
export const WebSearchResponse = z.strictObject({
  query: z.string(),
  results: z.array(WebSearchResult),
});
export type WebSearchResult = z.infer<typeof WebSearchResult>;
export type WebSearchResponse = z.infer<typeof WebSearchResponse>;
