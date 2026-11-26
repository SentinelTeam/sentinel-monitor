// Who counts as signed in, with real signed cookies on a real database. Google is not called: sessions are made the way Better Auth
// makes them after a sign-in, and the cookie is signed the way it signs it.
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { client as sql } from '../../../store/db';
import { signedToken } from '../../../test/auth';
import { resetData } from '../../../test/db';
import { createAuth } from '../auth';
import { betterAuthenticate } from '../better';

const SECRET = 'a-secret-for-the-tests-only-0123456789abcdef';
const base = { BETTER_AUTH_SECRET: SECRET, BETTER_AUTH_URL: 'http://localhost:3105' };
const auth = createAuth(base);
const authenticate = betterAuthenticate(auth);

let ctx: Awaited<typeof auth.$context>;
beforeAll(async () => {
  ctx = await auth.$context;
});
beforeEach(resetData);

// `stored` is what an admin has set as the person's role; the default of a new person is a reader.
async function signIn(email: string, name = 'Ana', stored?: string): Promise<Headers> {
  const made = await ctx.internalAdapter.createOAuthUser(
    { email, name, emailVerified: true },
    { accountId: `g-${email}`, providerId: 'google' },
  );
  if (stored !== undefined) await sql`UPDATE auth_user SET role = ${stored} WHERE id = ${made.user.id}`;
  const session = await ctx.internalAdapter.createSession(made.user.id);
  return new Headers({ cookie: `${ctx.authCookies.sessionToken.name}=${await signedToken(session.token, SECRET)}` });
}

describe('betterAuthenticate', () => {
  it('knows a person who signed in, and the role stored for them: a new person, whoever, is a reader', async () => {
    expect(await authenticate(await signIn('ana@sentinel-team.org', 'Ana'))).toEqual({
      email: 'ana@sentinel-team.org',
      name: 'Ana',
      role: 'reader',
    });
    expect((await authenticate(await signIn('bo@sentinel-team.org', 'Bo', 'analyst')))?.role).toBe('analyst');
    expect((await authenticate(await signIn('cy@sentinel-team.org', 'Cy', 'admin')))?.role).toBe('admin');
    expect((await authenticate(await signIn('stranger@example.org')))?.role).toBe('reader'); // anyone is let in, as a reader
  });

  it('reads what is stored as a role: an unknown word or nothing is a reader, several is the highest', async () => {
    expect((await authenticate(await signIn('d1@sentinel-team.org', 'D', 'user')))?.role).toBe('reader');
    expect((await authenticate(await signIn('d2@sentinel-team.org', 'D', '')))?.role).toBe('reader');
    expect((await authenticate(await signIn('d3@sentinel-team.org', 'D', 'reader,analyst')))?.role).toBe('analyst');
  });

  it('a role changed by an admin takes effect at the next request', async () => {
    const headers = await signIn('ana@sentinel-team.org');
    expect((await authenticate(headers))?.role).toBe('reader');
    await sql`UPDATE auth_user SET role = 'analyst'`;
    expect((await authenticate(headers))?.role).toBe('analyst');
  });

  it('knows nobody who has been banned, even with a good session, and again once unbanned', async () => {
    const headers = await signIn('ana@sentinel-team.org');
    expect(await authenticate(headers)).not.toBeNull();
    await sql`UPDATE auth_user SET banned = true`;
    expect(await authenticate(headers)).toBeNull();
    await sql`UPDATE auth_user SET banned = false`;
    expect(await authenticate(headers)).not.toBeNull();
  });

  it('knows nobody without a cookie, with a cookie that is not signed with our secret, or with a session that does not exist', async () => {
    expect(await authenticate(new Headers())).toBeNull();
    const good = await signIn('ana@sentinel-team.org');
    const token = decodeURIComponent(good.get('cookie')!.split('=')[1]!).split('.')[0]!;
    expect(
      await authenticate(
        new Headers({
          cookie: `${ctx.authCookies.sessionToken.name}=${encodeURIComponent(`${token}.bm90LWEtc2lnbmF0dXJl`)}`,
        }),
      ),
    ).toBeNull(); // the token is real, the signature is not
    expect(
      await authenticate(
        new Headers({
          cookie: `${ctx.authCookies.sessionToken.name}=${await signedToken('a-token-nobody-has', SECRET)}`,
        }),
      ),
    ).toBeNull();
  });

  it('knows nobody once the session has run out', async () => {
    const headers = await signIn('ana@sentinel-team.org');
    await sql`UPDATE auth_session SET "expiresAt" = now() - interval '1 minute'`;
    expect(await authenticate(headers)).toBeNull();
  });

  it('knows nobody who has been banned, an administrator too: a ban is a ban', async () => {
    const headers = await signIn('boss@sentinel-team.org', 'Boss', 'admin');
    expect((await authenticate(headers))?.role).toBe('admin');
    await sql`UPDATE auth_user SET banned = true`;
    expect(await authenticate(headers)).toBeNull();
  });
});
