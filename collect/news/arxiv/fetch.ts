// Ask arXiv for the newest papers in the categories of config.ts, one page at a time.
import Parser from 'rss-parser';
import { ARXIV_CONFIG } from './config';

// arXiv's own fields in the Atom entries, beside the standard ones that rss-parser already reads.
export interface ArxivItem extends Parser.Item {
  id?: string;
  summary?: string;
  published?: string;
  authors?: { name?: string[] }[];
  cats?: { $?: { term?: string } }[];
  primary?: { $?: { term?: string } };
}

const parser = new Parser<unknown, ArxivItem>({
  customFields: {
    item: [
      ['arxiv:primary_category', 'primary'],
      ['author', 'authors', { keepArray: true }],
      ['category', 'cats', { keepArray: true }],
      ['published', 'published'],
    ],
  } as never,
});

export function queryUrl(page: number): string {
  const params = new URLSearchParams({
    search_query: ARXIV_CONFIG.categories.map((c) => `cat:${c}`).join(' OR '),
    sortBy: 'submittedDate',
    sortOrder: 'descending',
    start: String(page * ARXIV_CONFIG.pageSize),
    max_results: String(ARXIV_CONFIG.pageSize),
  });
  return `${ARXIV_CONFIG.apiUrl}?${params}`;
}

export const parseAtom = async (xml: string): Promise<ArxivItem[]> => (await parser.parseString(xml)).items ?? [];

// One page of the newest papers: page 0 is the newest 100. Throws on a bad status or an answer that is not Atom.
export async function fetchPage(page: number): Promise<ArxivItem[]> {
  const res = await fetch(queryUrl(page), { signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`arXiv API: HTTP ${res.status}`);
  return parseAtom(await res.text());
}
