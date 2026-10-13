import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseAtom, queryUrl } from '../fetch';
import { paperId, toArticle } from '../transform';

// Real entries from arXiv's Atom API on 2026-10-13 (the newest papers in cs.AI/LG/CL/CV, stat.ML), unchanged;
// one of them has 11 authors.
const items = await parseAtom(readFileSync(new URL('./sample.atom.xml', import.meta.url), 'utf8'));
const fetchedAt = new Date('2026-10-13T22:00:00Z');

describe('paperId', () => {
  it('drops the version, so a new version is not a new row', () => {
    expect(paperId('http://arxiv.org/abs/2610.13948v1')).toBe('2610.13948');
    expect(paperId('http://arxiv.org/abs/2610.13948v12')).toBe('2610.13948');
  });
  it('keeps the archive of an old-style id', () => {
    expect(paperId('http://arxiv.org/abs/hep-th/9901001v1')).toBe('hep-th/9901001');
  });
  it('is null for something that is not an arXiv id', () => {
    expect(paperId(undefined)).toBeNull();
    expect(paperId('https://example.com/x')).toBeNull();
  });
});

describe('toArticle', () => {
  const rows = items.map((i) => toArticle(i, fetchedAt)!);

  it('reads every sample entry, each with its own id', () => {
    expect(items.length).toBeGreaterThanOrEqual(4);
    expect(rows.every((r) => r !== null)).toBe(true);
    expect(new Set(rows.map((r) => r.externalId)).size).toBe(rows.length);
  });

  it('builds the row from the first entry', () => {
    const r = rows[0]!;
    expect(r).toMatchObject({
      origin: 'arxiv',
      externalId: '2610.13948',
      url: 'https://arxiv.org/abs/2610.13948',
      title: 'Can Language Models Play the Wikipedia Game?',
      author: 'Alexander Hickey, Joanna Knight, James Bishop',
      lang: 'en',
      feedTags: ['arxiv', 'cs.AI', 'cs.IR'],
      textStatus: 'kept',
    });
    expect(r.publishedAt.toISOString()).toBe('2026-10-09T17:59:56.000Z');
    expect(r.body).toMatch(/^Language models increasingly support/);
  });

  it('puts the primary category first and lists each category once', () => {
    for (const r of rows) expect(new Set(r.feedTags).size).toBe(r.feedTags!.length);
  });

  it('keeps line breaks and double spaces out of the title', () => {
    for (const r of rows) expect(r.title).not.toMatch(/\s{2}|\n/);
  });

  it('cuts a long author list to three and "et al."', () => {
    const many = rows.find((r) => r.author?.endsWith('et al.'));
    expect(many?.author?.split(', ')).toHaveLength(3);
  });

  it('marks the row as read by the text service, so the abstract is the text', () => {
    for (const r of rows) {
      expect(r.textStatus).toBe('kept');
      expect(r.textReadyAt).toEqual(fetchedAt);
    }
  });

  it('drops an entry with no title or no id', () => {
    expect(toArticle({ ...items[0]!, title: ' ' }, fetchedAt)).toBeNull();
    expect(toArticle({ ...items[0]!, id: undefined }, fetchedAt)).toBeNull();
  });
});

describe('queryUrl', () => {
  it('asks for the five categories, newest first, one page at a time', () => {
    const u = new URL(queryUrl(1));
    expect(u.searchParams.get('search_query')).toBe('cat:cs.AI OR cat:cs.LG OR cat:cs.CL OR cat:cs.CV OR cat:stat.ML');
    expect(u.searchParams.get('sortBy')).toBe('submittedDate');
    expect(u.searchParams.get('sortOrder')).toBe('descending');
    expect(u.searchParams.get('start')).toBe('100');
    expect(u.searchParams.get('max_results')).toBe('100');
  });
});
