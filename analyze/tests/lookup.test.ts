import { describe, expect, it } from 'vitest';
import { LOOKUP } from '../config';
import {
  cleanCitations,
  collapseCopies,
  type Found,
  type Hit,
  mergeHits,
  renderFound,
  searchTerms,
  termsIn,
} from '../lib/lookup';

describe('searchTerms', () => {
  it('keeps the names and places of a description and drops the filler', () => {
    expect(
      searchTerms('I heard the Ebola outbreak in Congo just passed 11,000 cases, what do we have about it?'),
    ).toEqual(['heard', 'ebola', 'outbreak', 'congo', 'passed', 'cases']);
  });

  it('works for other alphabets, keeps short names like G7, and each word once', () => {
    expect(searchTerms('Путин посетил полигон; G7 G7 и UN 2026 11')).toEqual([
      'путин',
      'посетил',
      'полигон',
      'g7',
      '2026',
    ]);
  });

  it('stops at the most terms allowed', () => {
    const many = Array.from({ length: 30 }, (_, i) => `word${i}x`).join(' ');
    expect(searchTerms(many)).toHaveLength(LOOKUP.maxTerms);
  });

  it('is empty for nothing worth searching', () => {
    expect(searchTerms('what do you have about it?')).toEqual([]);
  });
});

describe('termsIn', () => {
  it('counts the terms found as a part of the text, ignoring case', () => {
    expect(termsIn(['missile', 'russia', 'iran'], 'Russia tested new Missiles')).toBe(2);
  });

  it('does not tell an accent from a plain letter, either way round', () => {
    expect(termsIn(['pena', 'asuncion'], 'Santiago Peña visited Asunción')).toBe(2);
    expect(termsIn(['peña', 'perú'], 'Peru and Pena')).toBe(2);
  });
});

const hit = (id: number, similarity: number | null, words = 0): Hit => ({ id, similarity, words });

describe('mergeHits', () => {
  it('drops what is under the bar, keeps what is over it, closest first', () => {
    const merged = mergeHits([hit(1, 0.7), hit(2, 0.1), hit(3, 0.5)], [], 5);
    expect(merged.map((h) => h.id)).toEqual([1, 3]);
  });

  it('is empty when nothing is close enough: unrelated text scores about 0.3', () => {
    expect(mergeHits([hit(1, 0.31), hit(2, 0.29)], [hit(3, 0.2, 3)], 5)).toEqual([]);
  });

  it('keeps only the items within a band of the best one when the best is high', () => {
    // best 0.8: the bar is 0.5, so 0.45 is out although it would pass a bar of 0.35
    expect(mergeHits([hit(1, 0.8), hit(2, 0.6), hit(3, 0.45)], [], 5).map((h) => h.id)).toEqual([1, 2]);
    // best 0.48: the bar stays at 0.35, so a vague description keeps more
    expect(mergeHits([hit(1, 0.48), hit(2, 0.4), hit(3, 0.36)], [], 5).map((h) => h.id)).toEqual([1, 2, 3]);
  });

  it('keeps an item found only by words when it has two of the terms and is not far under the bar, not when it has one', () => {
    const merged = mergeHits([], [hit(1, 0.4, 2), hit(2, 0.4, 1), hit(3, 0.2, 3)], 6);
    expect(merged.map((h) => h.id)).toEqual([1]);
  });

  it('lets a word hit be a little under the bar, since a name matters more than a vector', () => {
    expect(mergeHits([hit(1, 0.8)], [hit(9, 0.45, 2)], 6).map((h) => h.id)).toEqual([1, 9]);
  });

  it('needs only one term when the description has one or two', () => {
    expect(mergeHits([], [hit(1, 0.5, 1)], 2).map((h) => h.id)).toEqual([1]);
  });

  it('puts an item that both searches found before one that only one found', () => {
    const merged = mergeHits([hit(1, 0.9), hit(2, 0.8)], [hit(2, 0.8, 3), hit(3, 0.7, 3)], 5);
    expect(merged.map((h) => h.id)).toEqual([2, 1, 3]);
    expect(merged[0]).toEqual({ id: 2, similarity: 0.8, words: 3 });
  });

  it('stops at the limit', () => {
    const many = Array.from({ length: 80 }, (_, i) => hit(i + 1, 0.9 - i * 0.001));
    expect(mergeHits(many, [], 5)).toHaveLength(LOOKUP.maxItems);
    expect(mergeHits(many, [], 5, Infinity)).toHaveLength(80);
  });
});

describe('collapseCopies', () => {
  it('shows a headline once and counts the others, whatever the case and punctuation', () => {
    const out = collapseCopies([
      { title: 'Kenya discharges last Ebola patient', n: 1 },
      { title: 'Other news about a different thing', n: 2 },
      { title: 'KENYA discharges last Ebola patient!', n: 3 },
    ]);
    expect(out.map((o) => [o.n, o.copies])).toEqual([
      [1, 2],
      [2, 1],
    ]);
  });

  it('never merges items with no title or a short one', () => {
    const out = collapseCopies([{ title: null }, { title: null }, { title: 'AP News' }, { title: 'AP News' }]);
    expect(out).toHaveLength(4);
  });
});

describe('cleanCitations', () => {
  const offered = new Set(['n1', 't2', 'x3']);

  it('keeps the markers of items that were shown, in order of appearance, and takes out the others', () => {
    const r = cleanCitations('Said so [t2][n1]. Invented [n99] . Again [t2] and [c5].', offered);
    expect(r.text).toBe('Said so [t2][n1]. Invented. Again [t2] and.');
    expect(r.cited).toEqual(['t2', 'n1']);
  });
});

describe('renderFound', () => {
  const item: Found = {
    key: 'n12',
    kind: 'news_article',
    source: 'rss:rt',
    title: 'Ebola outbreak tops 11,000 cases',
    summary: 'RT reports the count passed 11,000.',
    url: null,
    discussionUrl: null,
    publishedAt: '2026-11-11T08:00:00.000Z',
    lang: 'ru',
    similarity: 0.7,
    copies: 3,
  };

  it('gives each item its key, kind, source, date, language and how many copies there were', () => {
    expect(renderFound([item])).toBe(
      [
        '[n12] news · rss:rt · 2026-11-11 · language ru',
        'TITLE: Ebola outbreak tops 11,000 cases',
        'SUMMARY: RT reports the count passed 11,000.',
        '(2 more items carried this same headline)',
      ].join('\n'),
    );
  });

  it('leaves out the title line when there is none and the language when it is English', () => {
    expect(renderFound([{ ...item, title: null, lang: 'en', copies: 1 }])).toBe(
      '[n12] news · rss:rt · 2026-11-11\nSUMMARY: RT reports the count passed 11,000.',
    );
  });
});
