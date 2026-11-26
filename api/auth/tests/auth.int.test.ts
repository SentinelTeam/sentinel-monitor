// Better Auth against our tables (migrations 0009 and 0010) on a real database, through the Drizzle adapter: the shape matches, sessions
// can be found, anyone with a verified address gets an account (as a reader), and nobody starts banned or with a role of their own choosing. Google itself is not called, so what happens in its callback (the
// encryption of the tokens it hands over, account.encryptOAuthTokens) is not covered here.
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { client as sql } from '../../../store/db';
import { resetData } from '../../../test/db';
import { createAuth } from '../auth';

const auth = createAuth({
  BETTER_AUTH_SECRET: 'a-secret-for-the-tests-only-0123456789abcdef',
  BETTER_AUTH_URL: 'http://localhost:3105',
});
const profile = (email: string, over: Record<string, unknown> = {}) => ({
  email,
  name: 'Ana',
  emailVerified: true,
  ...over,
});
const google = (accountId: string) => ({
  accountId,
  providerId: 'google',
  accessToken: 'plain-access-token',
  refreshToken: 'plain-refresh-token',
  idToken: 'plain-id-token',
});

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

  it('lets in anyone whose address Google has verified, whatever the domain, as a reader', async () => {
    await adapter.createOAuthUser(profile('guest@gmail.com'), google('g-2'));
    await adapter.createOAuthUser(profile('Bo@SENTINEL-team.org'), google('g-3'));
    await adapter.createOAuthUser(profile('stranger@example.org'), google('g-4'));
    expect((await sql`SELECT role FROM auth_user`).map((r) => r.role)).toEqual(['reader', 'reader', 'reader']);
  });

  it('refuses an address Google has not verified, and stores nothing', async () => {
    await expect(
      adapter.createOAuthUser(profile('liar@example.org', { emailVerified: false }), google('g-5')),
    ).rejects.toThrow();
    expect((await sql`SELECT 1 FROM auth_user`).length).toBe(0);
    expect((await sql`SELECT 1 FROM auth_account`).length).toBe(0);
  });

  it("deletes a person's sessions and accounts with the person", async () => {
    const made = await adapter.createOAuthUser(profile('ana@sentinel-team.org'), google('g-6'));
    await adapter.createSession(made.user.id);
    await sql`DELETE FROM auth_user WHERE id = ${made.user.id}`;
    expect((await sql`SELECT 1 FROM auth_session`).length).toBe(0);
    expect((await sql`SELECT 1 FROM auth_account`).length).toBe(0);
  });
});

describe('roles and bans on the user', () => {
  it('a new person is a reader, not banned', async () => {
    await adapter.createOAuthUser(profile('ana@sentinel-team.org'), google('g-10'));
    const [u] = await sql`SELECT role, banned, "banReason" FROM auth_user`;
    expect(u).toEqual({ role: 'reader', banned: false, banReason: null });
  });

  it('a new person starts as a reader and not banned, whatever the profile says', async () => {
    await adapter.createOAuthUser(profile('ana@sentinel-team.org', { role: 'admin', banned: true }), google('g-12'));
    expect((await sql`SELECT role, banned FROM auth_user`)[0]).toEqual({ role: 'reader', banned: false });
  });

  it('a banned person cannot get a session, and the others can', async () => {
    const made = await adapter.createOAuthUser(profile('ana@sentinel-team.org'), google('g-13'));
    await sql`UPDATE auth_user SET banned = true WHERE id = ${made.user.id}`;
    await expect(adapter.createSession(made.user.id)).rejects.toThrow();
    expect((await sql`SELECT 1 FROM auth_session`).length).toBe(0);
    await sql`UPDATE auth_user SET banned = false WHERE id = ${made.user.id}`;
    expect((await adapter.createSession(made.user.id)).userId).toBe(made.user.id);
  });
});
