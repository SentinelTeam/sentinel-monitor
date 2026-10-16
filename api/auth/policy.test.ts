import { describe, expect, it } from 'vitest';
import { authDisabled, googleDomainHint, isAdmin, isAllowed, readPolicy } from './policy';

const policy = readPolicy({ AUTH_ALLOWED_DOMAINS: 'Sentinel-Team.org, @example.org', AUTH_ALLOWED_EMAILS: 'Guest@gmail.com', AUTH_ADMIN_EMAILS: 'boss@sentinel-team.org; guest@gmail.com' });

describe('readPolicy', () => {
  it('reads comma, semicolon and space separated lists, lowercase, without @', () => {
    expect(policy).toEqual({ domains: ['sentinel-team.org', 'example.org'], emails: ['guest@gmail.com'], admins: ['boss@sentinel-team.org', 'guest@gmail.com'], openSignIn: false });
  });
  it('is empty when nothing is set', () => {
    expect(readPolicy({})).toEqual({ domains: [], emails: [], admins: [], openSignIn: false });
  });
  it('reads the switch for open sign-in, and only a clear yes', () => {
    for (const v of ['true', 'TRUE', 'on', '1', ' yes ']) expect(readPolicy({ AUTH_ALLOW_ANY_GOOGLE_ACCOUNT: v }).openSignIn).toBe(true);
    for (const v of ['false', 'off', '0', '', 'maybe', undefined]) expect(readPolicy({ AUTH_ALLOW_ANY_GOOGLE_ACCOUNT: v }).openSignIn).toBe(false);
  });
});

describe('isAllowed', () => {
  it('lets in a domain and a single address, whatever the capitalisation', () => {
    expect(isAllowed('Ana@SENTINEL-team.org', policy)).toBe(true);
    expect(isAllowed('guest@gmail.com', policy)).toBe(true);
  });
  it('keeps out the rest, including look-alikes and what is not an address', () => {
    for (const e of ['x@gmail.com', 'ana@evil-sentinel-team.org', 'ana@sentinel-team.org.evil.com', 'sentinel-team.org', '@sentinel-team.org', '', null, undefined]) {
      expect(isAllowed(e, policy)).toBe(false);
    }
  });
  it('lets in nobody when nothing is configured', () => {
    expect(isAllowed('ana@sentinel-team.org', readPolicy({}))).toBe(false);
  });
});

describe('open sign-in', () => {
  const open = readPolicy({ AUTH_ALLOW_ANY_GOOGLE_ACCOUNT: 'true', AUTH_ALLOWED_DOMAINS: 'sentinel-team.org' });
  it('lets in any address, whatever the lists say', () => {
    for (const e of ['x@gmail.com', 'ana@evil.example', 'Someone@Proton.me']) expect(isAllowed(e, open)).toBe(true);
  });
  it('still needs something that is an address', () => {
    for (const e of ['', 'nobody', '@x.org', 'x@', null, undefined]) expect(isAllowed(e, open)).toBe(false);
  });
  it('does not ask Google to refuse other domains', () => {
    expect(googleDomainHint(open)).toBeUndefined();
  });
  it('keeps the admins of the list admins', () => {
    expect(isAdmin('boss@gmail.com', readPolicy({ AUTH_ALLOW_ANY_GOOGLE_ACCOUNT: 'true', AUTH_ADMIN_EMAILS: 'boss@gmail.com' }))).toBe(true);
    expect(isAdmin('someone@gmail.com', readPolicy({ AUTH_ALLOW_ANY_GOOGLE_ACCOUNT: 'true', AUTH_ADMIN_EMAILS: 'boss@gmail.com' }))).toBe(false);
  });
});

describe('isAdmin', () => {
  it('is for the listed addresses that are also allowed in', () => {
    expect(isAdmin('boss@sentinel-team.org', policy)).toBe(true);
    expect(isAdmin('ana@sentinel-team.org', policy)).toBe(false);
    expect(isAdmin('boss@elsewhere.org', readPolicy({ AUTH_ADMIN_EMAILS: 'boss@elsewhere.org' }))).toBe(false); // listed but not allowed in
  });
});

describe('googleDomainHint', () => {
  it('asks Google to refuse other accounts only when one domain is the whole rule', () => {
    expect(googleDomainHint(readPolicy({ AUTH_ALLOWED_DOMAINS: 'sentinel-team.org' }))).toBe('sentinel-team.org');
    expect(googleDomainHint(policy)).toBeUndefined();
    expect(googleDomainHint(readPolicy({ AUTH_ALLOWED_DOMAINS: 'a.org', AUTH_ALLOWED_EMAILS: 'x@gmail.com' }))).toBeUndefined();
  });
});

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
