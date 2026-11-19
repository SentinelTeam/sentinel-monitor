// Dates and numbers for the reading pages. Everything is shown in UTC, like the 06:00 UTC day cutoff.

// Built by hand rather than with Intl: locales disagree on details ("Sept" vs "Sep"), and the server and
// the browser must print the same thing.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const at = (t: string) => new Date(t.length === 10 ? `${t}T12:00:00Z` : t); // a bare YYYY-MM-DD means that day
const pad = (n: number) => String(n).padStart(2, '0');

export const time = (t: string) => `${pad(at(t).getUTCHours())}:${pad(at(t).getUTCMinutes())}`; // 04:51
export const dayMonth = (t: string) => `${at(t).getUTCDate()} ${MONTHS[at(t).getUTCMonth()]}`; // 4 Oct
export const dayMonthTime = (t: string) => `${dayMonth(t)} ${time(t)}`; // 4 Oct 21:47
export const weekday = (t: string) => WEEKDAYS[at(t).getUTCDay()]!; // Monday
export const weekdayDayMonth = (t: string) => `${weekday(t).slice(0, 3)} ${dayMonth(t)}`; // Mon 5 Oct
export const initial = (t: string) => weekday(t).charAt(0); // M
export const dayLabel = (t: string) => dayMonth(t).toUpperCase(); // 4 OCT

export const num = (n: number) => n.toLocaleString('en-US');
export const plural = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;

// The date of the latest daily cutoff that has passed: today after 06:00 UTC, yesterday before.
export function cutoffToday(now = new Date()): string {
  return new Date(now.getTime() - 6 * 3_600_000).toISOString().slice(0, 10);
}

// Neighbouring dates, for stepping through periods.
export function shiftDate(date: string, days: number): string {
  return new Date(new Date(`${date}T00:00:00Z`).getTime() + days * 86_400_000).toISOString().slice(0, 10);
}

// Readable source names: "rss:ndtv" → "ndtv", "galerts" → "Google Alerts". Subreddits and accounts stay as they are.
export function sourceName(source: string): string {
  if (source === 'galerts') return 'Google Alerts';
  return source.replace(/^rss:/, '');
}

export function sourceKind(source: string): 'Reddit' | 'X' | '4chan' | 'news' {
  return source.startsWith('r/')
    ? 'Reddit'
    : source.startsWith('@')
      ? 'X'
      : source.startsWith('4chan/')
        ? '4chan'
        : 'news';
}

export const ITEM_KIND_LABEL = {
  news_article: 'news',
  reddit_post: 'Reddit post',
  reddit_comment: 'comment',
  tweet: 'tweet',
  chan_post: '4chan post',
  forum_comment: 'forum comment',
} as const;
