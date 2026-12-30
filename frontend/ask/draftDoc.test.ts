import { describe, expect, it } from 'vitest';
import { docToText, sectionProposals, sectionRange, sections, textToDoc, tidyDraft } from './draftDoc';

const REPORT = [
  '## Summary',
  '',
  'A storm of this size is **unlikely this winter** [w26], about 1 to 2% [w3][n12].',
  '',
  '## Evidence',
  '',
  '- The 1862 flood lasted 43 days [w1]',
  '- **ARkStorm 2.0** puts the yearly rate near 1 in 50 [w26]',
  '',
  '### The calculation',
  '',
  '1. Base rate: 0.01 a year',
  '2. Warming: + 0.012 per degree',
  '',
  'What people say, not a fact [d4].',
].join('\n');

describe('the draft as a document and back', () => {
  it('gives back the same text when nothing was edited', () => {
    expect(docToText(textToDoc(REPORT))).toBe(REPORT);
  });

  it('is stable: tidying twice changes nothing', () => {
    const messy = '# Title\n\n\n  ## Part  \ntext one\ntext two\n- a\n* b\n\n\nlast **bold  ** word';
    expect(tidyDraft(tidyDraft(messy))).toBe(tidyDraft(messy));
    expect(tidyDraft(messy)).toBe('# Title\n\n## Part\n\ntext one\ntext two\n\n- a\n- b\n\nlast **bold**   word');
  });

  it('makes headings, lists, bold and source chips', () => {
    const doc = textToDoc('## Head\n\nA **b** c [w26].\n\n- one [n1]\n- two');
    expect(doc.content!.map((b) => b.type)).toEqual(['heading', 'paragraph', 'bulletList']);
    expect(doc.content![0]).toEqual({
      type: 'heading',
      attrs: { level: 2 },
      content: [{ type: 'text', text: 'Head' }],
    });
    expect(doc.content![1]!.content).toEqual([
      { type: 'text', text: 'A ' },
      { type: 'text', text: 'b', marks: [{ type: 'bold' }] },
      { type: 'text', text: ' c ' },
      { type: 'citation', attrs: { key: 'w26' } },
      { type: 'text', text: '.' },
    ]);
    expect(doc.content![2]!.content).toHaveLength(2);
  });

  it('keeps the lines of a paragraph apart, so a numbered list survives', () => {
    const doc = textToDoc('1. one\n2. two');
    expect(doc.content![0]!.content!.map((n) => n.type)).toEqual(['text', 'hardBreak', 'text']);
    expect(docToText(doc)).toBe('1. one\n2. two');
  });

  it('gives an empty text one empty paragraph, and saves it as nothing', () => {
    expect(textToDoc('')).toEqual({ type: 'doc', content: [{ type: 'paragraph' }] });
    expect(docToText(textToDoc('  \n\n'))).toBe('');
  });

  it('leaves a proposed block out of what is saved', () => {
    const doc = textToDoc('One.\n\nTwo.');
    doc.content!.splice(1, 0, {
      type: 'proposal',
      attrs: { id: 'c1', kind: 'check', title: 'q', text: 'Found [w9].' },
    });
    expect(docToText(doc)).toBe('One.\n\nTwo.');
  });

  it('writes what the editor can hold and the text cannot as the nearest thing', () => {
    const doc = {
      type: 'doc',
      content: [
        {
          type: 'heading',
          attrs: { level: 2 },
          content: [{ type: 'text', text: 'Bold head', marks: [{ type: 'bold' }] }],
        },
        {
          type: 'bulletList',
          content: [
            {
              type: 'listItem',
              content: [
                { type: 'paragraph', content: [{ type: 'text', text: 'outer' }] },
                {
                  type: 'bulletList',
                  content: [
                    { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'inner' }] }] },
                  ],
                },
              ],
            },
          ],
        },
        { type: 'paragraph' },
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'see ', marks: [{ type: 'bold' }] },
            { type: 'citation', attrs: { key: 'w2' } },
          ],
        },
      ],
    };
    expect(docToText(doc)).toBe('## Bold head\n\n- outer inner\n\n**see** [w2]');
  });
});

describe('what the agent proposes after a round', () => {
  const agent = '## Summary\n\nNew summary [w1].\n\n## Estimate\n\nAbout 2%.\n\n## Still open\n\n- a lead';

  it('cuts a text into its sections', () => {
    expect(sections(agent).map((s) => s.title)).toEqual(['Summary', 'Estimate', 'Still open']);
    expect(sections(agent)[0]!.text).toBe('## Summary\n\nNew summary [w1].');
    expect(sections('no heading here')).toEqual([]);
  });

  it('proposes the sections the person does not have, never the list of leads', () => {
    const mine = '## Summary\n\nMy own summary.\n\n## Estimate\n\nAbout   2%.';
    const got = sectionProposals(agent, mine, 2, new Set());
    expect(got).toEqual([
      { id: 'r2:summary', kind: 'section', title: 'Summary', text: '## Summary\n\nNew summary [w1].' },
    ]);
  });

  it('does not propose again what was accepted or rejected', () => {
    expect(sectionProposals(agent, '', 2, new Set(['r2:summary']))).toHaveLength(1);
    expect(sectionProposals(agent, '', 2, new Set(['r2:summary', 'r2:estimate']))).toEqual([]);
  });

  it('finds where a section sits: from its heading to the next of the same level', () => {
    const blocks = [
      { level: 2, text: 'Summary' },
      null,
      { level: 3, text: 'Detail' },
      null,
      { level: 2, text: 'Estimate' },
      null,
    ];
    expect(sectionRange(blocks, 'summary')).toEqual({ from: 0, to: 4 });
    expect(sectionRange(blocks, 'Estimate')).toEqual({ from: 4, to: 6 });
    expect(sectionRange(blocks, 'Missing')).toBeNull();
  });
});
