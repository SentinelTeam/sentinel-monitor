// Who counts as signed in, with real signed cookies on a real database. Google is not called: sessions are made the way Better Auth
// makes them after a sign-in, and the cookie is signed the way it signs it.
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { client as sql } from '../../store/db';
import { signedToken } from '../../test/auth';
import { resetData } from '../../test/db';
import { createAuth } from './auth';
import { betterAuthenticate } from './better';
import { readPolicy } from './policy';

const SECRET = 'a-secret-for-the-tests-only-0123456789abcdef';
const base = { BETTER_AUTH_SECRET: SECRET, BETTER_AUTH_URL: 'http://localhost:3105', AUTH_ALLOWED_DOMAINS: 'sentinel-team.org', AUTH_ALLOWED_EMAILS: 'guest@gmail.com', AUTH_ADMIN_EMAILS: 'boss@sentinel-team.org' };
const auth = createAuth(base);
const authenticate = betterAuthenticate(auth, readPolicy(base));

let ctx: Awaited<typeof auth.$context>;
beforeAll(async () => {
  ctx = await auth.$context;
});
beforeEach(resetData);

async function signIn(email: string, name = 'Ana'): Promise<Headers> {
  const made = await ctx.internalAdapter.createOAuthUser({ email, name, emailVerified: true }, { accountId: `g-${email}`, providerId: 'google' });
  const session = await ctx.internalAdapter.createSession(made.user.id);
  return new Headers({ cookie: `${ctx.authCookies.sessionToken.name}=${await signedToken(session.token, SECRET)}` });
}

describe('betterAuthenticate', () => {
  it('knows a person who signed in, and their role (an analyst, or an admin if the address is in AUTH_ADMIN_EMAILS)', async () => {
    expect(await authenticate(await signIn('ana@sentinel-team.org', 'Ana'))).toEqual({ email: 'ana@sentinel-team.org', name: 'Ana', role: 'analyst' });
    expect(await authenticate(await signIn('boss@sentinel-team.org', 'Boss'))).toEqual({ email: 'boss@sentinel-team.org', name: 'Boss', role: 'admin' });
    expect((await authenticate(await signIn('guest@gmail.com')))?.role).toBe('analyst');
  });

  it('knows nobody without a cookie, with a cookie that is not signed with our secret, or with a session that does not exist', async () => {
    expect(await authenticate(new Headers())).toBeNull();
    const good = await signIn('ana@sentinel-team.org');
    const token = decodeURIComponent(good.get('cookie')!.split('=')[1]!).split('.')[0]!;
    expect(await authenticate(new Headers({ cookie: `${ctx.authCookies.sessionToken.name}=${encodeURIComponent(`${token}.bm90LWEtc2lnbmF0dXJl`)}` }))).toBeNull(); // the token is real, the signature is not
    expect(await authenticate(new Headers({ cookie: `${ctx.authCookies.sessionToken.name}=${await signedToken('a-token-nobody-has', SECRET)}` }))).toBeNull();
  });

  it('knows nobody once the session has run out', async () => {
    const headers = await signIn('ana@sentinel-team.org');
    await sql`UPDATE auth_session SET "expiresAt" = now() - interval '1 minute'`;
    expect(await authenticate(headers)).toBeNull();
  });

  it('stops knowing a person whose address is no longer allowed, even with a good session', async () => {
    const headers = await signIn('ana@sentinel-team.org');
    expect(await authenticate(headers)).not.toBeNull();
    const shrunk = betterAuthenticate(auth, readPolicy({ ...base, AUTH_ALLOWED_DOMAINS: 'other.org' })); // the list of who may come in shrinks
    expect(await shrunk(headers)).toBeNull();
  });
});
