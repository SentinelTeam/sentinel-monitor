// The settings page's way to the reading API, which the browser cannot reach (it only exists on the server's network).
// /settings/api/accounts, /lists, /tweets and /asks are forwarded to the same paths under /twitter, with the method, the query, the body and
// the token the browser sent. The API decides who may change what; this adds nothing and keeps nothing.
const API_URL = process.env.API_URL ?? 'http://127.0.0.1:3006';
const ALLOWED = new Set(['accounts', 'lists', 'tweets', 'asks']);

async function forward(req: Request, ctx: { params: Promise<{ path: string[] }> }): Promise<Response> {
  const { path } = await ctx.params;
  if (!ALLOWED.has(path[0] ?? '')) return Response.json({ error: 'not found' }, { status: 404 });
  const headers: Record<string, string> = {};
  for (const name of ['authorization', 'content-type']) {
    const value = req.headers.get(name);
    if (value) headers[name] = value;
  }
  const hasBody = req.method !== 'GET' && req.method !== 'DELETE';
  try {
    const res = await fetch(`${API_URL}/twitter/${path.map(encodeURIComponent).join('/')}${new URL(req.url).search}`, {
      method: req.method,
      headers,
      body: hasBody ? await req.text() : undefined,
      cache: 'no-store',
    });
    return new Response(await res.text(), { status: res.status, headers: { 'content-type': 'application/json' } });
  } catch (err) {
    return Response.json({ error: `can't reach the API at ${API_URL}: ${(err as Error).message}` }, { status: 502 });
  }
}

export { forward as GET, forward as POST, forward as PATCH, forward as PUT, forward as DELETE };
