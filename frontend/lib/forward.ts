// The pages' way to the API, which the browser cannot reach (it only exists on the server's network): the browser asks the pages' own
// server at /api/..., and this passes the request on, as it is, with the person's cookie. It decides nothing and keeps nothing: the API
// authenticates the cookie and says what the person may do (api/auth/access.ts).
//   /api/auth/...     → the API's /api/auth/...   (Better Auth: sign in with Google, the callback, sign out)
//   /api/twitter/...  → the API's /twitter/...
//   /api/items        → the API's /items
//   /api/lookups      → the API's /lookups (the quick lookups of Research: analysts and above, the API says so)
//   /api/research     → the API's /research (Research's runs: analysts and above, the API says so)
//   /api/users        → the API's /users (the Users screen: administrators only, the API says so)
//   /api/models       → the API's /models (the model list of Settings → Analysis: administrators only)
//   /api/analysis-settings → the API's /analysis-settings (changing a model there: administrators only)
// Anything else is a 404. The answer comes back as it came, including every Set-Cookie and a redirect (the Google callback ends in one):
// a redirect is passed on, not followed, because the browser has to follow it with the cookie it was just given.

// What goes from the browser to the API. Not `authorization`: a person's request cannot bring a credential of its own.
const REQUEST_HEADERS = ['cookie', 'content-type', 'origin', 'user-agent', 'x-forwarded-for'];
// What comes back. Set-Cookie is separate, as there can be several.
const RESPONSE_HEADERS = ['content-type', 'location', 'cache-control'];

export function upstream(apiUrl: string, path: string[], search: string): string | null {
  const [first, ...rest] = path;
  const enc = (parts: string[]) => parts.map(encodeURIComponent).join('/');
  if (first === 'auth') return `${apiUrl}/api/auth/${enc(rest)}${search}`;
  if (
    first === 'twitter' ||
    first === 'items' ||
    first === 'lookups' ||
    first === 'research' ||
    first === 'users' ||
    first === 'models' ||
    first === 'analysis-settings'
  )
    return `${apiUrl}/${enc(path)}${search}`;
  return null;
}

export async function forward(
  req: Request,
  path: string[],
  apiUrl: string,
  doFetch: typeof fetch = fetch,
): Promise<Response> {
  const url = upstream(apiUrl, path, new URL(req.url).search);
  if (!url) return Response.json({ error: 'not found' }, { status: 404 });

  const headers: Record<string, string> = {};
  for (const name of REQUEST_HEADERS) {
    const value = req.headers.get(name);
    if (value) headers[name] = value;
  }
  const hasBody = !['GET', 'HEAD', 'DELETE'].includes(req.method);
  try {
    const res = await doFetch(url, {
      method: req.method,
      headers,
      body: hasBody ? await req.arrayBuffer() : undefined,
      redirect: 'manual',
      cache: 'no-store',
    });
    const out = new Headers();
    for (const name of RESPONSE_HEADERS) {
      const value = res.headers.get(name);
      if (value) out.set(name, value);
    }
    for (const cookie of res.headers.getSetCookie()) out.append('set-cookie', cookie);
    return new Response([204, 205, 304].includes(res.status) ? null : await res.arrayBuffer(), {
      status: res.status,
      headers: out,
    });
  } catch (err) {
    return Response.json({ error: `can't reach the API at ${apiUrl}: ${(err as Error).message}` }, { status: 502 });
  }
}
