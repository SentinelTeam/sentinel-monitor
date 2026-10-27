// Turn GKG lines into news_articles rows. Ported from usul (gdelt/fetch.ts, filters.ts, transform.ts).
import { canonicalUrl, decodeEntities, sha256 } from '../../_shared/util';
import type { NewsArticleInsert } from '../../../store/schema';
import { GDELT_CONFIG } from './config';
import { GKG_COLUMN, GKG_COLUMN_COUNT, type GkgNode, type GkgRecord } from './types';

const NO_TITLE = 'New GKG node with high casualties (GKG can be unreliable)';
const DAY_MS = 24 * 60 * 60 * 1000;

// The extras column is a small XML string; the page title is the only part we use. GDELT leaves the page's own
// entities in it (&#x2013;, &amp;), so they are decoded here, once, before the title is stored.
export function pageTitle(extras: string): string {
  const raw = extras.match(/<PAGE_TITLE>(.*?)<\/PAGE_TITLE>/)?.[1];
  return (raw && decodeEntities(raw)) || NO_TITLE;
}

// Counts look like "KILL#12#people#1#...;WOUND#3#...". Returns the biggest numbers
// and whether either passes its threshold.
function parseCounts(counts: string): { report: boolean; killed: number; wounded: number } {
  let killed = 0;
  let wounded = 0;
  for (const pair of counts.split(';')) {
    const [type, num] = pair.split('#');
    const n = parseInt(num ?? '', 10);
    if (Number.isNaN(n)) continue;
    if (type === 'KILL') killed = n;
    if (type === 'WOUND') wounded = n;
  }
  return { report: killed > GDELT_CONFIG.minKilled || wounded > GDELT_CONFIG.minWounded, killed, wounded };
}

// GKG dates are UTC, written YYYYMMDDHHMMSS.
function parseDate(s: string): Date {
  const [y, mo, d, h, mi, sec] = [0, 4, 6, 8, 10, 12].map((i, k) => parseInt(s.slice(i, i + (k ? 2 : 4)), 10));
  return new Date(Date.UTC(y!, mo! - 1, d!, h!, mi!, sec!));
}

// The four columns we use from one line, or null for a blank or malformed line.
export function readRecord(line: string): GkgRecord | null {
  const c = line.split('\t');
  if (c.length < GKG_COLUMN_COUNT) return null;
  return {
    date: c[GKG_COLUMN.date]!,
    url: c[GKG_COLUMN.url]!,
    counts: c[GKG_COLUMN.counts]!,
    extras: c[GKG_COLUMN.extras]!,
  };
}

// The GKG lines whose counts pass the casualty thresholds.
export function parseGkg(content: string): GkgNode[] {
  const nodes: GkgNode[] = [];
  for (const line of content.split('\n')) {
    const record = readRecord(line);
    if (!record) continue;
    const { report, killed, wounded } = parseCounts(record.counts);
    if (!report) continue;
    nodes.push({ title: pageTitle(record.extras), link: record.url, date: parseDate(record.date), killed, wounded });
  }
  return nodes;
}

export function isFresh(date: Date, now = new Date()): boolean {
  const age = Math.abs(now.getTime() - date.getTime());
  return !Number.isNaN(age) && age <= GDELT_CONFIG.maxDaysOld * DAY_MS;
}

export function isGoodHost(url: string): boolean {
  try {
    return !GDELT_CONFIG.badHosts.includes(new URL(url).hostname);
  } catch {
    return false;
  }
}

export function toArticle(node: GkgNode, fetchedAt: Date): NewsArticleInsert {
  const url = canonicalUrl(node.link);
  return {
    origin: 'gdelt',
    externalId: sha256(url),
    url,
    title: node.title,
    // No text from GDELT: the counts are the only thing that says why the row was kept.
    body: `GDELT GKG counts: ${node.killed} killed, ${node.wounded} wounded`,
    author: null,
    lang: null,
    feedTags: ['gdelt', 'casualties'],
    publishedAt: node.date > fetchedAt ? fetchedAt : node.date,
    collectedAt: fetchedAt,
  };
}
