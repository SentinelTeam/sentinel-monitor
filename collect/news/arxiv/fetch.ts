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

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Throws on a bad status or an answer that is not Atom.
export async function fetchPapers(): Promise<ArxivItem[]> {
  const items: ArxivItem[] = [];
  for (let page = 0; page < ARXIV_CONFIG.pages; page++) {
    if (page > 0) await sleep(ARXIV_CONFIG.delayBetweenPagesMs);
    const res = await fetch(queryUrl(page), { signal: AbortSignal.timeout(60_000) });
    if (!res.ok) throw new Error(`arXiv API: HTTP ${res.status}`);
    const found = await parseAtom(await res.text());
    items.push(...found);
    if (found.length < ARXIV_CONFIG.pageSize) break;
  }
  return items;
}
