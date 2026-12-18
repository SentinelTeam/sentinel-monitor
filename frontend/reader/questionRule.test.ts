import { expect, test } from 'vitest';
import { ruleParts } from './questionRule';

test('a rule splits into yes, no and the notes after them', () => {
  expect(
    ruleParts(
      'Resolve Yes if a report gives a total of at least 15,000. A suspected case does not count. Resolve No if no report has been published by the deadline. Later publications do not change the outcome.',
    ),
  ).toEqual({
    yes: 'If a report gives a total of at least 15,000. A suspected case does not count.',
    no: 'If no report has been published by the deadline.',
    notes: 'Later publications do not change the outcome.',
  });
});

test('"Otherwise, no." and "Resolve No otherwise." both read as otherwise', () => {
  expect(ruleParts('Yes if the plant lost all power. Otherwise, no. Only IAEA statements count.')).toEqual({
    yes: 'If the plant lost all power.',
    no: 'Otherwise.',
    notes: 'Only IAEA statements count.',
  });
  expect(ruleParts('Resolve YES if the total reaches 15,000. Resolve No otherwise.')?.no).toBe('Otherwise.');
});

test('a rule that does not read that way is left whole', () => {
  expect(ruleParts('The question settles on the official count.')).toBeUndefined();
  expect(ruleParts('Yes if the count reaches 100.')).toBeUndefined();
});
