import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { sha256 } from '../../../_shared/util';
import { gkgUrlFrom } from '../fetch';
import { isFresh, isGoodHost, pageTitle, parseGkg, readRecord, toArticle } from '../transform';
import { GKG_COLUMN_COUNT } from '../types';

// Five real lines from the 2026-10-06 16:45 UTC GKG file: one with no casualties, three with KILL
// over 100 (one of them a year, which GDELT parses as a count) and one with WOUND over 1000.
const sample = readFileSync(new URL('./sample.gkg.tsv', import.meta.url), 'utf8');

describe('parseGkg', () => {
  const nodes = parseGkg(sample);

  it('keeps only the lines over the casualty cut', () => {
    expect(nodes).toHaveLength(4);
    expect(nodes.map((n) => n.link)).not.toContain(
      'https://wild941.com/2026/10/06/glorilla-has-beauty-acting-and-new-music-on-her-mind/',
    );
  });

  it('reads counts, UTC date and page title', () => {
    const n = nodes.find((x) => x.link.includes('mercurynews'))!;
    expect(n.killed).toBe(2026);
    expect(n.date.toISOString()).toBe('2026-10-06T16:45:00.000Z');
    expect(n.title).not.toBe('');
  });

  it('skips blank and short lines', () => {
    expect(parseGkg('\n\nnot\ta\tgkg\tline\n')).toEqual([]);
  });
});

describe('readRecord', () => {
  const lines = sample.split('\n').filter(Boolean);

  it('reads the four columns we use from a real line', () => {
    const r = readRecord(lines[1]!)!;
    expect(r.date).toMatch(/^\d{14}$/);
    expect(r.url).toMatch(/^https?:\/\//);
    expect(r.counts).toMatch(/^[A-Z_]+#\d+/);
    expect(r.extras).toContain('<PAGE_');
  });

  it('returns null for a blank line or one with too few columns', () => {
    expect(readRecord('')).toBeNull();
    expect(
      readRecord(
        Array(GKG_COLUMN_COUNT - 1)
          .fill('x')
          .join('\t'),
      ),
    ).toBeNull();
    expect(readRecord(Array(GKG_COLUMN_COUNT).fill('x').join('\t'))).not.toBeNull();
  });
});

describe('gkgUrlFrom', () => {
  it('takes the url on the third line', () => {
    const text = '1 a http://x/e.zip\n2 b http://x/m.zip\n3 c http://x/g.zip\n';
    expect(gkgUrlFrom(text)).toBe('http://x/g.zip');
  });
  it('fails when there is no GKG line', () => {
    expect(() => gkgUrlFrom('1 a http://x/e.zip\n')).toThrow();
  });
});

describe('filters', () => {
  const now = new Date('2026-10-06T12:00:00Z');
  it('isFresh drops dates more than 15 days from now, either way', () => {
    expect(isFresh(new Date('2026-10-01T00:00:00Z'), now)).toBe(true);
    expect(isFresh(new Date('2026-09-01T00:00:00Z'), now)).toBe(false);
    expect(isFresh(new Date('2026-12-01T00:00:00Z'), now)).toBe(false);
  });
  it('isGoodHost drops listed hosts and bad URLs', () => {
    expect(isGoodHost('https://www.youtube.com/watch?v=1')).toBe(false);
    expect(isGoodHost('nonsense')).toBe(false);
    expect(isGoodHost('https://aa.com.tr/x')).toBe(true);
  });
});

describe('pageTitle', () => {
  it('decodes the entities GDELT leaves in a title', () => {
    expect(pageTitle('<PAGE_TITLE>Gaza &#x2013; strike &amp; aftermath &#039;live&#039;</PAGE_TITLE>')).toBe(
      "Gaza \u2013 strike & aftermath 'live'",
    );
  });

  it('falls back when there is no title', () => {
    expect(pageTitle('<PAGE_AUTHORS>x</PAGE_AUTHORS>')).toMatch(/New GKG node/);
  });
});

describe('toArticle', () => {
  const fetchedAt = new Date('2026-10-06T17:00:00Z');
  const node = {
    title: 'T',
    link: 'https://aa.com.tr/x?utm_source=a',
    date: new Date('2026-10-06T16:45:00Z'),
    killed: 157,
    wounded: 0,
  };

  it('maps a node: hashed clean URL as id, counts in the body', () => {
    expect(toArticle(node, fetchedAt)).toMatchObject({
      origin: 'gdelt',
      externalId: sha256('https://aa.com.tr/x'),
      url: 'https://aa.com.tr/x',
      body: 'GDELT GKG counts: 157 killed, 0 wounded',
      publishedAt: node.date,
      collectedAt: fetchedAt,
    });
  });
  it('never dates an article after the fetch', () => {
    expect(toArticle({ ...node, date: new Date('2026-10-07T00:00:00Z') }, fetchedAt).publishedAt).toEqual(fetchedAt);
  });
});
