import { expect, test } from 'vitest';
import { boldParts, paragraphs } from './rationale';

test('**bold** parts are cut out of a line, and stars that do not close stay', () => {
  expect(boldParts('(a) **Time left:** about six weeks.')).toEqual([
    { text: '(a) ', bold: false },
    { text: 'Time left:', bold: true },
    { text: ' about six weeks.', bold: false },
  ]);
  expect(boldParts('no bold here')).toEqual([{ text: 'no bold here', bold: false }]);
  expect(boldParts('a ** b')).toEqual([{ text: 'a ** b', bold: false }]);
});

test('a blank line starts a paragraph, and a paragraph keeps its lines', () => {
  expect(paragraphs('(a) one\n(b) two\n\n\nRationale: three.\n\nProbability: 8%\n')).toEqual([
    ['(a) one', '(b) two'],
    ['Rationale: three.'],
    ['Probability: 8%'],
  ]);
});
