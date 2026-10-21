import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseArchive, parseCatalog, parseThread, postText, toRows } from '../transform';

// Six real threads archived on 2026-10-14/15, as 4chan's API returned them, unchanged: /g/, /biz/, /int/ (country flags and a
// tripcode), /news/ (a dead quote link, a spoiler, a link split by <wbr>), /sci/ (a cross-thread quote) and /k/.
const THREADS = ['g-110033045', 'biz-62759715', 'int-225426097', 'news-1533317', 'sci-17069362', 'k-65553090'];
const raw = (name: string) =>
  JSON.parse(readFileSync(new URL(`./threads/${name}.json`, import.meta.url), 'utf8')) as {
    posts: Record<string, unknown>[];
  };
const board = (name: string) => name.split('-')[0]!;
const fetchedAt = new Date('2026-10-15T12:00:00Z');
const rowsOf = (name: string) => toRows(board(name), parseThread(raw(name)), fetchedAt);

describe('postText', () => {
  it('turns <br> into a line break and keeps greentext and quote links as the text they show', () => {
    expect(
      postText(
        '<a href="#p1" class="quotelink">&gt;&gt;1</a><br><span class="quote">&gt;being armed is dystopian</span><br>good goy',
      ),
    ).toBe('>>1\n>being armed is dystopian\ngood goy');
  });

  it('removes <wbr> without leaving a space, so a link stays one link', () => {
    expect(postText('https://www.wsj.com/politics/electi<wbr>ons/trump')).toBe(
      'https://www.wsj.com/politics/elections/trump',
    );
  });

  it('decodes entities after removing tags: what somebody typed as text stays text', () => {
    expect(postText('I&#039;m &quot;in&quot; &amp; out<br>&lt;b&gt;bold&lt;/b&gt;')).toBe(
      'I\'m "in" & out\n<b>bold</b>',
    );
  });

  it('collapses three or more line breaks to one blank line and trims', () => {
    expect(postText('<br>one<br><br><br><br>two <br>three<br>')).toBe('one\n\ntwo\nthree');
  });

  it('is an empty string for an empty comment', () => {
    expect(postText('')).toBe('');
  });
});

describe('parseThread', () => {
  it('reads the posts of a real thread, the first post first', () => {
    const posts = parseThread(raw('g-110033045'));
    expect(posts).toHaveLength(8);
    expect(posts[0]).toMatchObject({ no: 110033045, resto: 0 });
    expect(posts.slice(1).every((p) => p.resto === 110033045)).toBe(true);
  });

  it('keeps only no, resto, time, sub and com of every post', () => {
    for (const name of THREADS)
      for (const p of parseThread(raw(name)))
        expect(Object.keys(p).every((k) => ['no', 'resto', 'time', 'sub', 'com'].includes(k))).toBe(true);
  });

  it('throws when the answer is not a thread', () => {
    expect(() => parseThread({})).toThrow(/no posts array/);
    expect(() => parseThread({ posts: [] })).toThrow(/first post/);
    expect(() => parseThread({ posts: [{ no: 5, resto: 3, time: 1 }] })).toThrow(/first post/);
    expect(() => parseThread(null)).toThrow(/no posts array/);
  });

  it('skips an entry that is not a post and keeps the rest', () => {
    const posts = parseThread({
      posts: [{ no: 5, resto: 0, time: 1 }, { nope: true }, { no: 6, resto: 5, time: 2 }, 'text'],
    });
    expect(posts.map((p) => p.no)).toEqual([5, 6]);
  });
});

describe('parseArchive', () => {
  it('reads the ids of a real archive.json', () => {
    const ids = parseArchive(JSON.parse(readFileSync(new URL('./archive-news.json', import.meta.url), 'utf8')));
    expect(ids).toHaveLength(45);
    expect(ids.every((n) => Number.isSafeInteger(n))).toBe(true);
  });

  it('throws when it is not a list, and drops what is not a number', () => {
    expect(() => parseArchive({ error: 'x' })).toThrow(/not a list/);
    expect(parseArchive([1, 'two', 3.5, null, 4])).toEqual([1, 4]);
  });
});

describe('toRows', () => {
  it('builds the row of a post: the id, the post’s own url, the text, the thread and who is the first post', () => {
    const rows = rowsOf('g-110033045');
    expect(rows[0]).toEqual({
      externalId: 'g/110033045',
      url: 'https://boards.4chan.org/g/thread/110033045#p110033045',
      author: null,
      body: '>usage limit reached',
      publishedAt: new Date(1791675221 * 1000),
      collectedAt: fetchedAt,
      board: 'g',
      threadNo: 110033045,
      postNo: 110033045,
      isOp: true,
      threadSubject: null,
    });
    expect(rows[2]).toMatchObject({
      externalId: 'g/110033089',
      url: 'https://boards.4chan.org/g/thread/110033045#p110033089',
      isOp: false,
      threadNo: 110033045,
    });
    expect(rows[2]!.body).toBe('>>110033045\n>Paused: Your free usage returns at 11:20 PM. Continue then.');
    expect(rows[3]!.body).toBe(">>110033089\nmfw i'm in an exam");
  });

  it('gives a post that is only a picture a null body', () => {
    expect(rowsOf('g-110033045')[1]!.body).toBeNull();
  });

  it('puts the thread’s subject on every row, even when the first post has no text', () => {
    const rows = rowsOf('biz-62759715');
    expect(rows[0]!.body).toBeNull();
    expect(rows.every((r) => r.threadSubject === 'It really is that easy')).toBe(true);
    expect(rows.filter((r) => r.isOp)).toHaveLength(1);
  });

  it('reads a real cross-thread quote, a dead quote, a spoiler and a split link', () => {
    expect(rowsOf('sci-17069362').find((r) => r.externalId === 'sci/17071301')!.body).toBe(
      '>>17064170\n[TerraTime] <- LLM level share map to acausal resource',
    );
    const news = rowsOf('news-1533317');
    const dead = news.find((r) => r.externalId === 'news/1533360')!.body!;
    expect(dead).toContain('>>1529518\n>>1529639');
    expect(dead).toContain("So-called 'Truth' is lies");
    expect(dead).toContain('Facts & Reality');
    const spoiler = news.find((r) => r.externalId === 'news/1533363')!.body!;
    expect(spoiler).toContain(
      'https://www.wsj.com/politics/elections/trump-cries-election-fraud-in-court-his-lawyers-dont-11605271267',
    );
    expect(spoiler).toContain("' If. '");
    expect(spoiler).not.toMatch(/<|>(?!>|[a-zA-Z])/);
  });

  it('never carries who wrote it: no author, no name, no tripcode, no country, no file', () => {
    const intRaw = raw('int-225426097').posts;
    expect(intRaw.some((p) => 'trip' in p)).toBe(true); // the fixture does have them
    expect(intRaw.some((p) => 'country' in p)).toBe(true);
    for (const name of THREADS) {
      const rows = rowsOf(name);
      expect(rows.every((r) => r.author === null)).toBe(true);
      expect(
        rows.every(
          (r) =>
            Object.keys(r).sort().join() ===
            'author,board,body,collectedAt,externalId,isOp,postNo,publishedAt,threadNo,threadSubject,url',
        ),
      ).toBe(true);
      const text = JSON.stringify(rows);
      for (const p of raw(name).posts)
        for (const key of ['trip', 'country', 'name', 'filename', 'md5']) {
          const value = p[key];
          if (typeof value === 'string' && value !== 'Anonymous') expect(text).not.toContain(`"${value}"`);
        }
      expect(text).not.toMatch(/"(trip|country|country_name|name|tim|filename|ext|md5|fsize)"/);
    }
  });

  it('gives every post of the six threads its own id, and each thread one first post', () => {
    const all = THREADS.flatMap(rowsOf);
    expect(all.length).toBeGreaterThan(100);
    expect(new Set(all.map((r) => r.externalId)).size).toBe(all.length);
    for (const name of THREADS) {
      const rows = rowsOf(name);
      expect(rows.filter((r) => r.isOp)).toHaveLength(1);
      expect(rows[0]!.isOp).toBe(true);
      expect(rows.every((r) => r.threadNo === rows[0]!.threadNo && r.externalId.startsWith(`${board(name)}/`))).toBe(
        true,
      );
    }
  });

  it('uses the fetch time for a post dated in the future', () => {
    const rows = toRows('g', [{ no: 5, resto: 0, time: Math.floor(fetchedAt.getTime() / 1000) + 3600 }], fetchedAt);
    expect(rows[0]!.publishedAt).toEqual(fetchedAt);
  });
});

describe('parseCatalog', () => {
  // A real /g/ catalog page of 2026-10-14, cut to five threads: the sticky, a thread with no replies, three busy ones (the
  // first posts have names, flags and files, as in every catalog).
  const catalog = JSON.parse(readFileSync(new URL('./catalog-g.json', import.meta.url), 'utf8'));
  const threads = parseCatalog(catalog);

  it('reads the five threads, with their number, replies, last activity and sticky flag', () => {
    expect(threads).toHaveLength(5);
    expect(threads[0]).toMatchObject({ no: 105076684, sticky: true });
    expect(threads[2]).toMatchObject({ no: 110066383, replies: 143, sticky: false });
    expect(threads[2]!.lastModified).toBe(1792016055);
  });

  it('takes the newest post of a thread from its last replies, or the thread’s own number when it has none', () => {
    const raw = catalog[0].threads as { no: number; last_replies?: { no: number }[] }[];
    for (const [i, t] of raw.entries()) {
      const last = t.last_replies?.at(-1)?.no;
      expect(threads[i]!.newestNo).toBe(last ?? t.no);
    }
    expect(threads[1]).toMatchObject({ no: 110066748, replies: 0, newestNo: 110066748 });
    expect(threads[2]!.newestNo).toBe(110067338);
    expect(threads.every((t) => t.newestNo >= t.no)).toBe(true);
  });

  it('keeps only those five fields: no name, tripcode, flag or file of the first post gets through', () => {
    for (const t of threads)
      expect(Object.keys(t).sort()).toEqual(['lastModified', 'newestNo', 'no', 'replies', 'sticky']);
    const text = JSON.stringify(threads);
    expect(text).not.toMatch(/name|trip|country|filename|md5|Anonymous|com/);
  });

  it('throws when the answer is not a catalog, and skips an entry that is not a thread', () => {
    expect(() => parseCatalog({ error: 1 })).toThrow(/not a list/);
    expect(() => parseCatalog([{ page: 1 }])).toThrow(/without threads/);
    expect(
      parseCatalog([{ page: 1, threads: [{ nope: true }, { no: 7, replies: 0, last_modified: 5 }] }]).map((t) => t.no),
    ).toEqual([7]);
  });
});
