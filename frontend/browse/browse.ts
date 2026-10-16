// What the Browse page shows about an item: how to name its kind and cut its text.
import type { BrowseItem } from '../../api/contract';

export const KIND_OPTIONS = [
  { value: '', label: 'Everything' },
  { value: 'news_article', label: 'News' },
  { value: 'reddit_post', label: 'Reddit posts' },
  { value: 'reddit_comment', label: 'Reddit comments' },
  { value: 'tweet', label: 'Tweets' },
  { value: 'chan_post', label: '4chan' },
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
