import { expect, test } from 'vitest';
import { lineParts, paragraphs } from './rationale';

test('**bold** parts are cut out of a line, and stars that do not close stay', () => {
  expect(lineParts('(a) **Time left:** about six weeks.')).toEqual([
    { text: '(a) ' },
    { text: 'Time left:', bold: true },
    { text: ' about six weeks.' },
  ]);
  expect(lineParts('no bold here')).toEqual([{ text: 'no bold here' }]);
  expect(lineParts('a ** b')).toEqual([{ text: 'a ** b' }]);
});

test('a blank line starts a paragraph, and a paragraph keeps its lines', () => {
  expect(paragraphs('(a) one\n(b) two\n\n\nRationale: three.\n\nProbability: 8%\n')).toEqual([
    ['(a) one', '(b) two'],
    ['Rationale: three.'],
    ['Probability: 8%'],
  ]);
});

test('a [link](https://…) keeps its text and its address; brackets that are no link stay as text', () => {
  expect(lineParts('- [1](https://example.org/a_b?x=1) and [n12]')).toEqual([
    { text: '- ' },
    { text: '1', href: 'https://example.org/a_b?x=1' },
    { text: ' and [n12]' },
  ]);
  expect(lineParts('[click](javascript:alert(1))')).toEqual([{ text: '[click](javascript:alert(1))' }]);
});
