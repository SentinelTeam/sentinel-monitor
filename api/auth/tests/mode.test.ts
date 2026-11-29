import { describe, expect, it } from 'vitest';
import { authDisabled, authSecret } from '../mode';

describe('authDisabled', () => {
  it('is only for a machine that says AUTH_MODE=off and NODE_ENV=development', () => {
    expect(authDisabled({ AUTH_MODE: 'off', NODE_ENV: 'development' })).toBe(true);
  });
  it('is not for production, nor for a service that sets no NODE_ENV (the compose services), nor without AUTH_MODE', () => {
    expect(authDisabled({ AUTH_MODE: 'off', NODE_ENV: 'production' })).toBe(false);
    expect(authDisabled({ AUTH_MODE: 'off' })).toBe(false);
    expect(authDisabled({ NODE_ENV: 'development' })).toBe(false);
    expect(authDisabled({ AUTH_MODE: 'on', NODE_ENV: 'development' })).toBe(false);
  });
});

describe('authSecret', () => {
  it('gives the secret of the environment', () => {
    expect(authSecret({ BETTER_AUTH_SECRET: ' a-secret-of-our-own-0123456789abcdef ' })).toBe(
      'a-secret-of-our-own-0123456789abcdef',
    );
  });
  it('refuses to go on without one, whatever NODE_ENV says', () => {
    expect(() => authSecret({})).toThrow(/BETTER_AUTH_SECRET is not set/);
    expect(() => authSecret({ BETTER_AUTH_SECRET: '  ', NODE_ENV: 'development' })).toThrow(/BETTER_AUTH_SECRET/);
    expect(() => authSecret({ NODE_ENV: 'production' })).toThrow(/BETTER_AUTH_SECRET/);
  });
  it("refuses the library's own default, which anyone can look up", () => {
    expect(() => authSecret({ BETTER_AUTH_SECRET: 'better-auth-secret-12345678901234567890' })).toThrow(
      /BETTER_AUTH_SECRET/,
    );
  });
});
