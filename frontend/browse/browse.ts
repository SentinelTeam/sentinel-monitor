// What the Browse page shows about an item: how to name its kind and cut its text.
import type { BrowseItem } from '../../api/contract';

export const KIND_OPTIONS = [
  { value: '', label: 'Everything' },
  { value: 'news_article', label: 'News' },
  { value: 'reddit_post', label: 'Reddit posts' },
  { value: 'reddit_comment', label: 'Reddit comments' },
  { value: 'tweet', label: 'Tweets' },
  { value: 'chan_post', label: '4chan' },
  { value: 'forum_comment', label: 'Forum comments' },
] as const;

export const PERIODS = [
  { label: 'Last hour', hours: 1 },
  { label: 'Last 24 hours', hours: 24 },
  { label: 'Last 7 days', hours: 24 * 7 },
  { label: 'Last 30 days', hours: 24 * 30 },
] as const;

export const KIND_LABEL: Record<BrowseItem['kind'], string> = {
  news_article: 'news',
  reddit_post: 'Reddit post',
  reddit_comment: 'comment',
  tweet: 'tweet',
  chan_post: '4chan',
  forum_comment: 'forum comment',
};

// The text as far as a list can show: the first `max` characters, cut at a word.
export function excerpt(text: string | null, max = 420): string {
  if (!text) return '';
  const t = text.replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), max - 40))}…`;
}

// The items of an older page, added to the ones shown: the page starts with the item the last one ended with (items share seconds), so
// those already shown are left out.
export function addPage(shown: BrowseItem[], page: BrowseItem[]): BrowseItem[] {
  const have = new Set(shown.map((i) => i.key));
  return [...shown, ...page.filter((i) => !have.has(i.key))];
}

// ── the address ─────────────────────────────────────────────────────────
// The filters of Browse live in the address (/browse?kind=tweet&q=hormuz&hours=168), so a view can be sent to someone and a reload keeps it.
// What is the default is left out of it.

export interface Filters {
  kind: string; // a value of KIND_OPTIONS; '' is everything
  source: string; // part of a feed, subreddit, account or board
  q: string; // the words searched
  list: string; // a Twitter list; only for tweets
  hours: number; // one of PERIODS
}

export const DEFAULT_HOURS = 24;

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export function parseFilters(sp: Record<string, string | string[] | undefined>): Filters {
  const kind = one(sp.kind) ?? '';
  const hours = Number(one(sp.hours));
  return {
    kind: KIND_OPTIONS.some((k) => k.value === kind) ? kind : '',
    source: (one(sp.source) ?? '').trim().slice(0, 100),
    q: (one(sp.q) ?? '').trim().slice(0, 200),
    list: kind === 'tweet' ? (one(sp.list) ?? '').trim().slice(0, 100) : '',
    hours: PERIODS.some((p) => p.hours === hours) ? hours : DEFAULT_HOURS,
  };
}

// The address for these filters: the path alone when they are all the default.
export function filtersHref(f: Filters): string {
  const q = new URLSearchParams();
  if (f.kind) q.set('kind', f.kind);
  if (f.source.trim()) q.set('source', f.source.trim());
  if (f.q.trim()) q.set('q', f.q.trim());
  if (f.kind === 'tweet' && f.list) q.set('list', f.list);
  if (f.hours !== DEFAULT_HOURS) q.set('hours', String(f.hours));
  const s = q.toString();
  return s ? `/browse?${s}` : '/browse';
}
