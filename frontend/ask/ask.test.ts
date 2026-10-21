import { describe, expect, it } from 'vitest';
import { blocksOf, citationNumbers, isLive, partsOf } from './ask';

describe('blocksOf', () => {
  it('splits paragraphs on blank lines, and turns lines that all start with "- " into a list', () => {
    expect(blocksOf('First paragraph\nstill the first.\n\n- one\n- two\n\nLast one.')).toEqual([
      { kind: 'p', lines: ['First paragraph still the first.'] },
      { kind: 'ul', lines: ['one', 'two'] },
      { kind: 'p', lines: ['Last one.'] },
    ]);
  });

  it('keeps a paragraph that only has some lines starting with "- " as a paragraph', () => {
    expect(blocksOf('Intro\n- not a list')).toEqual([{ kind: 'p', lines: ['Intro - not a list'] }]);
  });

  it('is empty for nothing', () => {
    expect(blocksOf('  \n\n ')).toEqual([]);
  });
});

describe('partsOf', () => {
  it('cuts a line into text and citations', () => {
    expect(partsOf('Oil rose [t12][t7]. Then fell [t3].')).toEqual([
      { text: 'Oil rose ' },
      { cite: 't12' },
      { cite: 't7' },
      { text: '. Then fell ' },
      { cite: 't3' },
      { text: '.' },
    ]);
    expect(partsOf('No sources.')).toEqual([{ text: 'No sources.' }]);
  });
});

describe('citationNumbers', () => {
  it('numbers the tweets in the order they are first cited', () => {
    expect([...citationNumbers('A [t5][t2]. B [t5]. C [t9].')]).toEqual([
      ['t5', 1],
      ['t2', 2],
      ['t9', 3],
    ]);
  });
});

describe('isLive', () => {
  it('is true until the ask is over', () => {
    expect(['queued', 'filtering', 'summarizing'].every(isLive)).toBe(true);
    expect(['done', 'failed', 'cancelled'].some(isLive)).toBe(false);
  });
});
