// The MCP server's HTTP side: where it listens, who may call it, how often. The tools themselves are in tools.ts and server.ts.
// Two ways to run it, decided by the settings (mcp/README.md):
//   - local: bound to this machine, at /mcp, no secret. Only programs on this machine reach it.
//   - public: behind a reverse proxy with HTTPS, at /mcp/<MCP_SECRET>. The secret part of the address is the only lock: Claude's connectors
//     accept a server with no sign-in or one with OAuth, and nothing in between, so a fixed password cannot be sent in a header.
import { timingSafeEqual } from 'node:crypto';
import { createMcpExpressApp } from '@modelcontextprotocol/sdk/server/express.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { Express, Request, Response } from 'express';
import { buildServer } from './server';
import type { ToolDeps } from './tools';

export interface Settings {
  host: string; // the address it binds to
  port: number;
  publicHost: string | null; // the host name people reach it by, through the proxy
  secret: string | null; // the secret part of the address
  perMinute: number; // the most requests answered in a minute, all callers together
}

const LOCAL = ['127.0.0.1', 'localhost', '::1'];
export const SECRET_MIN = 32;

// Reads the settings, and refuses a combination that would leave the server open: anything but "this machine only" needs the secret.
export function readSettings(env: Record<string, string | undefined>): Settings {
  const host = env.MCP_HOST?.trim() || '127.0.0.1';
  const port = Number(env.MCP_PORT ?? 3007);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`MCP_PORT is not a port: ${env.MCP_PORT}`);
  const publicHost = env.MCP_PUBLIC_HOST?.trim().toLowerCase() || null;
  if (publicHost && !/^[a-z0-9.-]+$/.test(publicHost))
    throw new Error('MCP_PUBLIC_HOST is a host name only (mcp.example.org): no https://, no port, no path.');
  const secret = env.MCP_SECRET?.trim() || null;
  if (secret && !new RegExp(`^[A-Za-z0-9_-]{${SECRET_MIN},}$`).test(secret))
    throw new Error(
      `MCP_SECRET needs at least ${SECRET_MIN} letters, digits, - or _. Make one with: openssl rand -hex 32`,
    );
  if (!secret && (publicHost || !LOCAL.includes(host)))
    throw new Error(
      'MCP_SECRET is not set. The server refuses to listen beyond this machine without it (make one with: openssl rand -hex 32).',
    );
  const perMinute = Number(env.MCP_RATE_PER_MINUTE ?? 300);
  if (!Number.isInteger(perMinute) || perMinute < 1)
    throw new Error(`MCP_RATE_PER_MINUTE is not a whole number above 0: ${env.MCP_RATE_PER_MINUTE}`);
  return { host, port, publicHost, secret, perMinute };
}

// The path of the endpoint. Never log it when there is a secret.
export const endpointPath = (s: Settings) => (s.secret ? `/mcp/${s.secret}` : '/mcp');

// At most `perMinute` requests in any one minute by the clock, counted over all callers: Claude's calls come from Anthropic's addresses, so a
// count per address would tell nobody apart. Returns how many seconds to wait, or 0 when the request may pass.
export function limiter(perMinute: number, now: () => number = Date.now) {
  let minute = -1;
  let count = 0;
  return (): number => {
    const t = now();
    const m = Math.floor(t / 60_000);
    if (m !== minute) {
      minute = m;
      count = 0;
    }
    count += 1;
    return count > perMinute ? Math.ceil(((m + 1) * 60_000 - t) / 1000) : 0;
  };
}

const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};
const rpcError = (res: Response, status: number, message: string) =>
  res.status(status).json({ jsonrpc: '2.0', error: { code: -32000, message }, id: null });

export function buildApp(settings: Settings, deps: ToolDeps, now: () => number = Date.now): Express {
  // A request whose Host header is not one of these is refused (403) before its body is read: a web page cannot reach a local server through
  // the browser, and the public one answers to its own name only.
  const app = createMcpExpressApp({
    host: settings.host,
    allowedHosts: [...(settings.publicHost ? [settings.publicHost] : []), '127.0.0.1', 'localhost', '[::1]'],
  });
  const wait = limiter(settings.perMinute, now);

  // For the healthcheck of the compose file. Says nothing about the data.
  app.get('/health', (_req, res) => res.json({ ok: true }));

  // With a secret the route is /mcp/<anything>, and a wrong value is answered like a page that does not exist.
  const allowed = (req: Request) => !settings.secret || same(String(req.params.secret ?? ''), settings.secret);
  const route = settings.secret ? '/mcp/:secret' : '/mcp';

  // "Streamable HTTP", without sessions: every request stands alone, with a server and a transport of its own. Any number of copies can run, and
  // nothing is lost in a restart. This is the transport Claude's connectors use; a server that only speaks over a terminal is not seen by Research.
  app.post(route, async (req, res) => {
    if (!allowed(req)) return void res.status(404).end();
    const seconds = wait();
    if (seconds) {
      res.setHeader('Retry-After', String(seconds));
      return void rpcError(res, 429, `Too many requests. Try again in ${seconds} seconds.`);
    }
    const server = buildServer(deps);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (e) {
      console.error('[mcp]', e);
      if (!res.headersSent)
        res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'Internal server error' }, id: null });
    }
  });
  // Without sessions there is nothing to listen on and nothing to close.
  const notAllowed = (req: Request, res: Response) =>
    allowed(req) ? void rpcError(res, 405, 'Method not allowed.') : void res.status(404).end();
  app.get(route, notAllowed);
  app.delete(route, notAllowed);
  return app;
}
