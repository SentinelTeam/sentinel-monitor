// Checking a report's citations against what the run retrieved.
import { describe, expect, it } from 'vitest';
import { checkCitations, cleanReport, recheckReport } from '../research/cite';
import { newEvidence } from '../research/tools';

const evidence = () => {
  const e = newEvidence();
  e.items.set('n1', {
    key: 'n1',
    kind: 'news_article',
    source: 'rss:test',
    title: 'T',
    summary: 'S',
    url: null,
    discussionUrl: null,
    publishedAt: '2026-11-10T00:00:00.000Z',
    lang: 'en',
    similarity: 0.6,
    copies: 1,
  });
  e.items.set('t2', { ...e.items.get('n1')!, key: 't2', kind: 'tweet' });
  e.web.set('w1', { key: 'w1', title: 'Page', url: 'https://web.example/1', description: 'D' });
  e.talk.set('d1', {
    key: 'd1',
    id: 'reddit_post:1',
    thread: { type: 'reddit', postId: 1 },
    kind: 'reddit_post',
    source: 'r/singularity',
    author: 'someone',
    title: 'T',
    text: 'what someone wrote',
    url: 'https://reddit.com/r/x/1',
    publishedAt: '2026-11-10T00:00:00.000Z',
    score: null,
  });
  return e;
};

describe('cleanReport', () => {
  it('keeps citations of what was retrieved (items and web pages) and marks them cited', () => {
    const r = cleanReport('A claim [n1][w1]. Another [t2].', evidence());
    expect(r.text).toBe('A claim [n1][w1]. Another [t2].');
    expect(r.removed).toBe(0);
    expect(r.items.map((i) => [i.key, i.cited])).toEqual([
      ['n1', true],
      ['t2', true],
    ]);
    expect(r.web.map((w) => [w.key, w.cited])).toEqual([['w1', true]]);
  });

  it('takes out a citation of something that was never retrieved, and tidies what it leaves', () => {
    const r = cleanReport('A claim [n99] here. Another one ([w7]) too [n1] .', evidence());
    expect(r.text).toBe('A claim here. Another one too [n1].');
    expect(r.removed).toBe(2);
    expect(r.items.find((i) => i.key === 't2')!.cited).toBe(false);
  });

  it('a retrieved item that is not cited stays in the list, marked not cited (the page folds those)', () => {
    const r = cleanReport('Nothing cited.', evidence());
    expect(r.items.every((i) => !i.cited)).toBe(true);
    expect(r.items).toHaveLength(2);
  });

  it('a discussion key may stand only in the section for what people say; anywhere else it is taken out and counted apart', () => {
    const text =
      '## Answer\nIt happened [n1] and people agree [d1].\n\n## What people are saying (unreviewed)\nA user wrote it was fake [d1].\n\n## Gaps\n- Unknown [d1].';
    const r = cleanReport(text, evidence());
    expect(r.misplaced).toBe(2); // in the answer and in the gaps
    expect(r.removed).toBe(0);
    expect(r.text).toContain('It happened [n1] and people agree.');
    expect(r.text).toContain('A user wrote it was fake [d1].');
    expect(r.text).toContain('- Unknown.');
    expect(r.talk.map((t) => [t.key, t.cited])).toEqual([['d1', true]]);
  });

  it('with no such section, every discussion key is taken out; one never retrieved is an invention as for any other source', () => {
    const r = cleanReport('A claim [d1]. Another [d9].', evidence());
    expect(r.misplaced).toBe(1);
    expect(r.removed).toBe(1);
    expect(r.talk[0]!.cited).toBe(false);
  });

  it('a source of the other kinds may be cited in the section for what people say', () => {
    const r = cleanReport('## What people are saying\nConfirmed by a report [n1], said a user [d1].', evidence());
    expect(r.misplaced).toBe(0);
    expect(r.text).toContain('[n1]');
  });
});

describe('recheckReport (a person edited a finished report)', () => {
  // The report as the worker stored it: the lists hold everything the model was shown, the cited ones marked.
  const stored = () =>
    cleanReport('## Answer\nIt happened [n1].\n\n## What people are saying\nA person said so [d1].', evidence());

  it('runs the same rules on the new text: what the run retrieved stays, an invented key and a misplaced discussion mark are taken out', () => {
    const r = recheckReport(
      stored(),
      '## Answer\nIt happened [n1][n99] and a person said so [d1].\n\n## What people are saying\nAgain [d1] and [d77].',
    );
    expect(r.text).toBe(
      '## Answer\nIt happened [n1] and a person said so.\n\n## What people are saying\nAgain [d1] and.',
    );
    expect(r.removed).toBe(2); // [n99] and [d77]
    expect(r.misplaced).toBe(1); // [d1] in the answer
  });

  it('works out which sources are cited again from the new text, and keeps the lists', () => {
    const before = stored();
    expect(before.items.filter((i) => i.cited).map((i) => i.key)).toEqual(['n1']);
    const r = recheckReport(before, '## Answer\nA tweet said it [t2] and a page [w1].');
    expect(r.items.map((i) => [i.key, i.cited])).toEqual([
      ['n1', false],
      ['t2', true],
    ]);
    expect(r.web.map((w) => [w.key, w.cited])).toEqual([['w1', true]]);
    expect(r.talk.map((t) => [t.key, t.cited])).toEqual([['d1', false]]);
    expect(r.removed).toBe(0);
  });

  it('a text with no citations at all is allowed: nothing is cited', () => {
    const r = recheckReport(stored(), '## Answer\nNothing certain.');
    expect(r.text).toBe('## Answer\nNothing certain.');
    expect([...r.items, ...r.web, ...r.talk].some((x) => x.cited)).toBe(false);
  });

  it('gives the same result as the model path for the same text and the same evidence', () => {
    const text = '## Answer\nOne [n1][n9]. Two [w1].\n\n## What people are saying\nThree [d1][d5].';
    const viaModel = cleanReport(text, evidence());
    const viaEdit = recheckReport(cleanReport('x', evidence()), text);
    expect(viaEdit).toEqual(viaModel);
  });
});

describe('checkCitations with talkAnywhere (the answer to a question has no sections)', () => {
  const have = { items: new Set(['n1']), web: new Set(['w1']), talk: new Set(['d1']) };
  it('keeps a [d..] outside "What people are saying" when allowed, and takes a key never retrieved out as before', () => {
    const text = 'A person wrote it [d1], a news item says so [n1], and a ghost [n9] [d9].';
    const strict = checkCitations(text, have);
    expect(strict).toMatchObject({ removed: 2, misplaced: 1 });
    const loose = checkCitations(text, have, { talkAnywhere: true });
    expect(loose.text).toBe('A person wrote it [d1], a news item says so [n1], and a ghost.');
    expect(loose).toMatchObject({ removed: 2, misplaced: 0 });
    expect([...loose.cited].sort()).toEqual(['d1', 'n1']);
  });
});
