// The pages' way to the reading API: see lib/forward.ts. Nothing is decided here; the API knows who is asking from the cookie.
import { forward } from '../../../lib/forward';

const API_URL = process.env.API_URL ?? 'http://127.0.0.1:3006';

async function handler(req: Request, ctx: { params: Promise<{ path: string[] }> }): Promise<Response> {
  return forward(req, (await ctx.params).path, API_URL);
}

export { handler as GET, handler as POST, handler as PATCH, handler as PUT, handler as DELETE };
