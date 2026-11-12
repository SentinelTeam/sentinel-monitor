import { describe, expect, it } from 'vitest';
import { citeNumbers, citeParts, isLookupLive, lookupBlocks } from './lookup';

describe('lookupBlocks', () => {
  it('makes headings, paragraphs and lists out of the answer', () => {
    const text =
      '## What we have\nIt passed 11,000 [n1].\nSecond line.\n\n## Perspectives\n- RT: counts [n2]\n- Reuters: deaths [t3]\n\n## Gaps\nNone.';
    expect(lookupBlocks(text)).toEqual([
      { kind: 'h', lines: ['What we have'] },
      { kind: 'p', lines: ['It passed 11,000 [n1]. Second line.'] },
      { kind: 'h', lines: ['Perspectives'] },
      { kind: 'ul', lines: ['RT: counts [n2]', 'Reuters: deaths [t3]'] },
      { kind: 'h', lines: ['Gaps'] },
      { kind: 'p', lines: ['None.'] },
    ]);
  });

  it('is empty for nothing', () => {
    expect(lookupBlocks(' \n\n ')).toEqual([]);
  });
});

describe('citations', () => {
  it('cuts a line into text and the items it cites, of any kind', () => {
    expect(citeParts('A [n12][x3] B [c9].')).toEqual([
      { text: 'A ' },
      { cite: 'n12' },
      { cite: 'x3' },
      { text: ' B ' },
      { cite: 'c9' },
      { text: '.' },
    ]);
  });

  it('numbers the items in the order the answer first cites them', () => {
    expect([...citeNumbers('A [t5] B [n1] C [t5]')]).toEqual([
      ['t5', 1],
      ['n1', 2],
    ]);
  });
});

describe('isLookupLive', () => {
  it('is true while it is waiting or working', () => {
    expect(['queued', 'working', 'done', 'failed', 'cancelled'].map(isLookupLive)).toEqual([
      true,
      true,
      false,
      false,
      false,
    ]);
  });
});
