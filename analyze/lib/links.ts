// Where a link in a tweet leads. Tweets carry short links (t.co, reut.rs, wapo.st, bloom.bg); the report should link to the article.
// A short link answers a plain request with a redirect, so no page is downloaded: only the Location header of each hop is read.
// Results are kept in resolved_links, so a link seen again costs nothing.
import { client as sql } from '../../store/db';
import { isPublicHttpUrl } from '../../collect/news_text/fetch'; // the same guard: a link must not point this process at the private network
import { mapLimited } from '../../collect/_shared/util';
import { LINKS } from '../config';

// Twitter's own addresses lead nowhere outside it (t.co is its shortener: it has to be followed, but where it ends is the answer).
const TWITTER_PAGE = /^https?:\/\/([a-z0-9-]+\.)*(x\.com|twitter\.com)\//i;
const TWITTER_ANY = /^https?:\/\/([a-z0-9-]+\.)*(x\.com|twitter\.com|t\.co|twimg\.com)\//i;
export const isTwitterAddress = (u: string) => TWITTER_ANY.test(u);

// The first address in a text that is not a page of Twitter itself (a quoted tweet) or one `skip` says to pass over, without the
// punctuation after it. Reddit text has its links in markdown, `[word](https://…)`: the closing bracket is cut with the rest.
export function firstLink(body: string | null, skip: (link: string) => boolean = () => false): string | null {
  for (const m of body?.matchAll(/https?:\/\/[^\s<>"]+/gi) ?? []) {
    const link = m[0].replace(/[.,;:!?)\]}'”’]+$/, '');
    if (!TWITTER_PAGE.test(link) && !skip(link)) return link;
  }
  return null;
}

// The first address in the text of a Reddit post or comment that leads outside Reddit.
export const firstOutsideLink = (body: string | null): string | null => firstLink(body, (l) => isReddit(l));

// One request: the status and, for a redirect, where it points. Replaceable, so tests need no network.
export type Fetcher = (url: string, signal: AbortSignal) => Promise<{ status: number; location: string | null }>;
const real: Fetcher = async (url, signal) => {
  const res = await fetch(url, {
    redirect: 'manual',
    headers: { 'user-agent': LINKS.userAgent, accept: '*/*' },
    signal,
  });
  await res.body?.cancel();
  return { status: res.status, location: res.headers.get('location') };
};

// The address the link ends at, or null when it cannot be followed: an error, a timeout, too many hops, a private address, or a link
// that is itself dead. The last page is not judged: a news site that refuses us (401, 403) after the redirect has still told us where
// the article is.
export async function followLink(start: string, get: Fetcher = real): Promise<string | null> {
  const signal = AbortSignal.timeout(LINKS.timeoutMs);
  let url = start;
  try {
    for (let hop = 0; hop <= LINKS.maxHops; hop++) {
      if (!isPublicHttpUrl(url)) return null;
      const { status, location } = await get(url, signal);
      if (status >= 300 && status < 400 && location) {
        url = new URL(location, url).toString();
        continue;
      }
      return hop > 0 || status < 400 ? url : null;
    }
    return null; // too many hops
  } catch {
    return null;
  }
}

// Each address with where it leads (null: not followed). Known results come from the table; the others are followed, a few at a time.
export async function resolveLinks(urls: string[], get: Fetcher = real): Promise<Map<string, string | null>> {
  const unique = [...new Set(urls)];
  const out = new Map<string, string | null>();
  if (unique.length === 0) return out;
  const known = await sql<{ url: string; final_url: string | null }[]>`
    SELECT url, final_url FROM resolved_links
    WHERE url = ANY(${unique}::text[])
      AND (final_url IS NOT NULL OR resolved_at > now() - make_interval(hours => ${LINKS.retryFailedAfterHours}))`;
  for (const k of known) out.set(k.url, k.final_url);
  await mapLimited(
    unique.filter((u) => !out.has(u)),
    LINKS.concurrency,
    async (u) => {
      const final = await followLink(u, get);
      out.set(u, final);
      await sql`
        INSERT INTO resolved_links (url, final_url) VALUES (${u}, ${final})
        ON CONFLICT (url) DO UPDATE SET final_url = excluded.final_url, resolved_at = now()`;
    },
  );
  return out;
}

// An address without the parts that only say where a visitor came from (utm_*, referring_host, fbclid...): Reddit's own share of an
// article adds them, and a link copied into notes should be the article's. An address with none of them is returned unchanged.
const TRACKING = /^(utm_.*|referring_host|fbclid|gclid|igshid|mc_cid|mc_eid|taid|ftag|linkid)$/i;
export function cleanLink(u: string): string {
  try {
    const x = new URL(u);
    const drop = [...x.searchParams.keys()].filter((k) => TRACKING.test(k));
    if (drop.length === 0) return u;
    for (const k of drop) x.searchParams.delete(k);
    return x.toString();
  } catch {
    return u;
  }
}

// Reddit's own pages and media: what a post links to when it has nothing outside Reddit to link to.
export const isReddit = (u: string) => /^https?:\/\/([a-z0-9-]+\.)*(reddit\.com|redd\.it|redditmedia\.com)\//i.test(u);

// An address that leads outside Reddit and Twitter: what an item can stand for as its original.
export const isOutside = (u: string | null | undefined): u is string =>
  !!u && /^https?:\/\//i.test(u) && !isReddit(u) && !isTwitterAddress(u);

// Links a reader can click. A Reddit post's `url` is what it links to (usually an article, sometimes a relative path for a
// crosspost: "/r/x/comments/…"); its `permalink` is its own page. The link to the source is the first, the discussion the second.
const absolute = (u: string | null | undefined): string | null =>
  !u ? null : u.startsWith('/') ? `https://www.reddit.com${u}` : /^https?:\/\//.test(u) ? cleanLink(u) : null;

// A Hacker News story's own page: the discussion of the article it submitted. The story's id is news_articles.external_id.
export const HN_THREAD = 'https://news.ycombinator.com/item?id=';
// In SQL, as the `permalink` of a news item: the Hacker News page of a story, null for every other feed. `n` is news_articles.
export const HN_PERMALINK_SQL = `CASE WHEN n.origin = 'hn' THEN '${HN_THREAD}' || n.external_id END`;

// `linkedUrl` is what an item points at outside its own site: for a comment, what the post it was made under links to, or else where a
// link in its own text leads; for a tweet, where the link in its text leads; for a text post, where a link in its text leads. Such an
// item stands for that link (the article is the source, the item's own page the discussion). With none, or with a link that leads
// back to Reddit (or, for a tweet, Twitter), it has nothing outside and keeps its own page.
// A news item has a `permalink` only when it came by Hacker News: the article is the source, the story's page the discussion (an Ask HN
// has no article: its page is the source and there is no second link).
export function itemLinks(
  kind: string,
  url: string | null,
  permalink: string | null,
  linkedUrl?: string | null,
): { url: string | null; discussionUrl: string | null } {
  if (kind === 'reddit_comment' || kind === 'tweet') {
    const own = absolute(url);
    const linked = absolute(linkedUrl);
    const outside = linked && !(kind === 'tweet' ? isTwitterAddress(linked) : isReddit(linked));
    return outside ? { url: linked, discussionUrl: own } : { url: own, discussionUrl: null };
  }
  if (kind === 'news_article') {
    const own = absolute(permalink);
    const link = absolute(url) ?? own;
    return { url: link, discussionUrl: own && own !== link ? own : null };
  }
  if (kind !== 'reddit_post') return { url: absolute(url), discussionUrl: null };
  const link = absolute(url) ?? absolute(permalink);
  const own = absolute(permalink);
  // A text post (its link is its own page) that links to an article in its text stands for the article.
  const linked = absolute(linkedUrl);
  if (linked && !isReddit(linked) && (!link || isReddit(link))) return { url: linked, discussionUrl: own };
  return { url: link, discussionUrl: own && own !== link ? own : null };
}
