import { describe, expect, it } from 'vitest';
import { authDisabled, safeNext } from './authMode';

describe('authDisabled', () => {
  it('is only for a machine that says AUTH_MODE=off and NODE_ENV=development', () => {
    expect(authDisabled({ AUTH_MODE: 'off', NODE_ENV: 'development' })).toBe(true);
  });
  it('is not for production, nor without NODE_ENV, nor without AUTH_MODE', () => {
    expect(authDisabled({ AUTH_MODE: 'off', NODE_ENV: 'production' })).toBe(false);
    expect(authDisabled({ AUTH_MODE: 'off' })).toBe(false);
    expect(authDisabled({ NODE_ENV: 'development' })).toBe(false);
  });
});

describe('safeNext', () => {
  it('keeps a path of this site', () => {
    expect(safeNext('/research/14?x=1')).toBe('/research/14?x=1');
  });
  it('drops anything that leaves it', () => {
    for (const n of [
      'https://evil.test',
      '//evil.test',
      '/\\evil.test',
      'javascript:alert(1)',
      'ask',
      '',
      null,
      undefined,
      '/a\nb',
    ])
      expect(safeNext(n)).toBe('/digest');
  });
});
