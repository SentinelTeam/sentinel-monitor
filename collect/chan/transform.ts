// Read 4chan's JSON into posts, and posts into chan_posts rows. Pure: no network, no database.
import { decodeEntities } from '../_shared/util';
import type { chanPosts } from '../../store/schema';
import { CHAN_CONFIG } from './config';
import type { CatalogThread, ChanPost } from './types';

export type ChanPostInsert = typeof chanPosts.$inferInsert;

// A comment as plain text. 4chan sends HTML: <br> is a line break, <wbr> is a hint to break a long word (it sits inside links:
// `electi<wbr>ons`, so it must go without leaving a space), a quote link is `<a class="quotelink">&gt;&gt;123</a>` and
// greentext is `<span class="quote">&gt;text</span>`; both read fine as the text they show. Entities are decoded after the
// tags are removed, so a `&lt;b&gt;` somebody typed stays text.
export function postText(html: string): string {
  return decodeEntities(
    html
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<wbr\s*\/?>/gi, '')
      .replace(/<[^>]*>/g, ''),
  )
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// The five fields we keep, from one post of the JSON. Null when it is not a post (no number or no time). Everything else in the
// object is left behind here.
function pickPost(raw: unknown): ChanPost | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (!Number.isSafeInteger(r.no) || !Number.isSafeInteger(r.time)) return null;
  const post: ChanPost = {
    no: r.no as number,
    resto: Number.isSafeInteger(r.resto) ? (r.resto as number) : 0,
    time: r.time as number,
  };
  if (typeof r.sub === 'string') post.sub = r.sub;
  if (typeof r.com === 'string') post.com = r.com;
  return post;
}

// The posts of a thread's JSON (`{ posts: [...] }`), first post first. Throws when it is not a thread: no posts, or a first
// post that is not the thread's own (resto 0).
export function parseThread(json: unknown): ChanPost[] {
  const list = (json as { posts?: unknown } | null)?.posts;
  if (!Array.isArray(list)) throw new Error('4chan thread: no posts array in the answer');
  const posts = list.map(pickPost).filter((p): p is ChanPost => p !== null);
  if (posts.length === 0 || posts[0]!.resto !== 0)
    throw new Error('4chan thread: the first post is not the thread’s own');
  return posts;
}

// The ids of an archive.json (a plain list of thread numbers). Throws when it is not one.
export function parseArchive(json: unknown): number[] {
  if (!Array.isArray(json)) throw new Error('4chan archive.json: the answer is not a list');
  return json.filter((n): n is number => Number.isSafeInteger(n));
}

// The live threads of a board's catalog (`[{ page, threads: [...] }, ...]`). Throws when it is not one. Only five fields of each
// thread are read; `last_replies` gives the newest post's number, which says whether the thread has something we do not.
export function parseCatalog(json: unknown): CatalogThread[] {
  if (!Array.isArray(json)) throw new Error('4chan catalog: the answer is not a list of pages');
  const threads: CatalogThread[] = [];
  for (const page of json) {
    const list = (page as { threads?: unknown } | null)?.threads;
    if (!Array.isArray(list)) throw new Error('4chan catalog: a page without threads');
    for (const raw of list) {
      const r = raw as Record<string, unknown> | null;
      if (!r || !Number.isSafeInteger(r.no)) continue;
      const last = Array.isArray(r.last_replies)
        ? r.last_replies
            .map((x) => (x as { no?: unknown } | null)?.no)
            .filter((n): n is number => Number.isSafeInteger(n))
        : [];
      threads.push({
        no: r.no as number,
        replies: Number.isSafeInteger(r.replies) ? (r.replies as number) : 0,
        lastModified: Number.isSafeInteger(r.last_modified) ? (r.last_modified as number) : 0,
        newestNo: Math.max(r.no as number, ...last),
        sticky: r.sticky === 1,
      });
    }
  }
  return threads;
}

// The rows of a thread's posts. `external_id` is `<board>/<post number>`; the url points at the post in its thread; there is
// no author, ever; the subject of the thread (the first post's) goes on every row, so a reply can be read on its own.
export function toRows(board: string, posts: ChanPost[], fetchedAt: Date): ChanPostInsert[] {
  const op = posts[0]!;
  const subject = op.sub ? decodeEntities(op.sub).trim() : '';
  return posts.map((p) => {
    const published = new Date(p.time * 1000);
    return {
      externalId: `${board}/${p.no}`,
      url: `${CHAN_CONFIG.siteBase}/${board}/thread/${op.no}#p${p.no}`,
      author: null,
      body: (p.com ? postText(p.com) : '') || null,
      publishedAt: published > fetchedAt ? fetchedAt : published,
      collectedAt: fetchedAt,
      board,
      threadNo: op.no,
      postNo: p.no,
      isOp: p.no === op.no,
      threadSubject: subject || null,
    };
  });
}
