import { expect, test } from 'vitest';
import { codeProblem, shownCode } from './deviceCode';

test('a code is shown as the terminal prints it', () => {
  expect(shownCode('abcdefgh')).toBe('ABCD-EFGH');
  expect(shownCode('ABCD-EFGH')).toBe('ABCD-EFGH');
  expect(shownCode('abc')).toBe('ABC');
});

test('a code that cannot be approved says why, and one that can says nothing', () => {
  expect(codeProblem(null, 'pending')).toBe('');
  expect(codeProblem('expired_token', undefined)).toContain('run out');
  expect(codeProblem('invalid_request', undefined)).toContain('no such code');
  expect(codeProblem('unknown', undefined)).toContain('could not be checked');
  expect(codeProblem(null, 'approved')).toContain('already approved');
  expect(codeProblem(null, 'denied')).toContain('refused');
});
