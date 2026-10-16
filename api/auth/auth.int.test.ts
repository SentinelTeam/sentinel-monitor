// Better Auth against our tables (migration 0009_auth) on a real database, through the Drizzle adapter: the shape matches, sessions
// can be found, and nobody outside the policy gets an account. Google itself is not called, so what happens in its callback (the
// encryption of the tokens it hands over, account.encryptOAuthTokens) is not covered here.
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { client as sql } from '../../store/db';
import { resetData } from '../../test/db';
import { createAuth } from './auth';

const auth = createAuth({
  BETTER_AUTH_SECRET: 'a-secret-for-the-tests-only-0123456789abcdef',
  BETTER_AUTH_URL: 'http://localhost:3105',
  AUTH_ALLOWED_DOMAINS: 'sentinel-team.org',
  AUTH_ALLOWED_EMAILS: 'guest@gmail.com',
});
const profile = (email: string, over: Record<string, unknown> = {}) => ({ email, name: 'Ana', emailVerified: true, ...over });
const google = (accountId: string) => ({ accountId, providerId: 'google', accessToken: 'plain-access-token', refreshToken: 'plain-refresh-token', idToken: 'plain-id-token' });

let adapter: Awaited<typeof auth.$context>['internalAdapter'];
beforeAll(async () => {
  adapter = (await auth.$context).internalAdapter;
});
beforeEach(resetData);

describe('Better Auth on our tables', () => {
  it('makes an allowed user, its Google account and a session that can be found again', async () => {
    const made = await adapter.createOAuthUser(profile('ana@sentinel-team.org'), google('g-1'));
    expect(made.user.email).toBe('ana@sentinel-team.org');

    const [acc] = await sql`SELECT "providerId", "accountId" FROM auth_account`;
    expect(acc).toEqual({ providerId: 'google', accountId: 'g-1' });

    const session = await adapter.createSession(made.user.id);
    const found = await adapter.findSession(session.token);
    expect(found?.user.email).toBe('ana@sentinel-team.org');
    expect(found?.session.userId).toBe(made.user.id);
  });

  it('lets in a single address that is allowed, and a domain address in any capitalisation', async () => {
    await adapter.createOAuthUser(profile('guest@gmail.com'), google('g-2'));
    await adapter.createOAuthUser(profile('Bo@SENTINEL-team.org'), google('g-3'));
    expect((await sql`SELECT 1 FROM auth_user`).length).toBe(2);
  });

  it('refuses an address outside the policy, and one Google has not verified, and stores nothing', async () => {
    await expect(adapter.createOAuthUser(profile('mallory@evil.com'), google('g-4'))).rejects.toThrow();
    await expect(adapter.createOAuthUser(profile('ana@sentinel-team.org', { emailVerified: false }), google('g-5'))).rejects.toThrow();
    expect((await sql`SELECT 1 FROM auth_user`).length).toBe(0);
    expect((await sql`SELECT 1 FROM auth_account`).length).toBe(0);
  });

  it('deletes a person\'s sessions and accounts with the person', async () => {
    const made = await adapter.createOAuthUser(profile('ana@sentinel-team.org'), google('g-6'));
    await adapter.createSession(made.user.id);
    await sql`DELETE FROM auth_user WHERE id = ${made.user.id}`;
    expect((await sql`SELECT 1 FROM auth_session`).length).toBe(0);
    expect((await sql`SELECT 1 FROM auth_account`).length).toBe(0);
  });
});
