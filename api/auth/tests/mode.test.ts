import { describe, expect, it } from 'vitest';
import { authDisabled } from '../mode';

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
