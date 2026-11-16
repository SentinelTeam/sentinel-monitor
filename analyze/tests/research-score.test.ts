// Scoring a research report mechanically.
import { describe, expect, it } from 'vitest';
import type { Found } from '../lib/lookup';
import type { Report } from '../research/cite';
import { scoreRun, sentencesOf } from '../research/score';

const item = (id: number, cited: boolean) =>
  ({
    key: `n${id}`,
    kind: 'news_article',
    source: 's',
    title: 't',
    summary: 's',
    url: null,
    discussionUrl: null,
    publishedAt: '2026-11-10T00:00:00.000Z',
    lang: 'en',
    similarity: 0.5,
    copies: 1,
    cited,
  }) as Found & { cited: boolean };
const report = (text: string, over: Partial<Report> = {}): Report => ({
  text,
  items: [item(10, true), item(20, false), item(30, true)],
  web: [{ key: 'w1', title: 'p', url: 'https://x', description: 'd', cited: true }],
  talk: [],
  removed: 0,
  misplaced: 0,
  ...over,
});

describe('sentencesOf', () => {
  it('leaves out headings, list markers and fragments, and splits lines into sentences', () => {
    const text =
      '## Answer\nThe report was published on Thursday [n10]. It found a doubling of speed [n30].\n\n## Gaps\n- Nothing else is known here [w1].\n- Unknown.';
    expect(sentencesOf(text)).toEqual([
      'The report was published on Thursday [n10].',
      'It found a doubling of speed [n30].',
      'Nothing else is known here [w1].',
    ]);
  });
});

describe('scoreRun', () => {
  it('counts the sentences that carry a citation, the invented ones that were removed, and what was shown and cited', () => {
    const s = scoreRun(
      report(
        '## Answer\nThe report was published on Thursday [n10]. It found a doubling of speed with no source given.\n',
        { removed: 2 },
      ),
    );
    expect(s).toMatchObject({
      sentences: 2,
      citedSentences: 1,
      citationCoverage: 0.5,
      removedCitations: 2,
      itemsShown: 3,
      itemsCited: 2,
      webShown: 1,
      webCited: 1,
    });
    expect(s.expectedTotal).toBeUndefined();
  });

  it('a report with nothing to cite has full coverage (nothing is claimed without a source)', () => {
    expect(scoreRun(report('## Answer\nShort.')).citationCoverage).toBe(1);
  });

  it('with expected ids: how many the run found, and how many the report cites', () => {
    const s = scoreRun(report('A claim that has a citation in it [n10].'), { ids: [10, 20, 99] });
    expect(s).toMatchObject({ expectedTotal: 3, expectedFound: 2, expectedCited: 1 });
  });
});
