// The MCP server over real HTTP, as Claude's connector reaches it: a real client and the Streamable HTTP transport against the app listening on a
// free port, with the searches replaced by fakes (no database). It checks the three locks of the public way of running it: the secret part of
// the address, the host name, and the limit on requests.
import { type Server, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, describe, expect, it } from 'vitest';
import { type Settings, buildApp, endpointPath, limiter, readSettings } from '../app';

const SECRET = 'a'.repeat(64);
const deps = { onUsage: () => {}, find: async () => [], findTalk: async () => [] };

let server: Server | undefined;
afterEach(() => server?.close());

async function start(settings: Partial<Settings>, now?: () => number): Promise<string> {
  const all: Settings = { host: '127.0.0.1', port: 0, publicHost: null, secret: null, perMinute: 300, ...settings };
  server = buildApp(all, deps, now).listen(0, '127.0.0.1');
  await new Promise((done) => server!.once('listening', done));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
const init = {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-ai', version: '1' } },
};
// Sent with node's own http, because `fetch` does not let a caller choose the Host header.
function post(url: string, headers: Record<string, string> = {}) {
  return new Promise<{ status: number; headers: Record<string, unknown>; text: string }>((done, fail) => {
    const req = request(
      url,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
      },
      (res) => {
        let text = '';
        res.on('data', (c) => (text += c));
        res.on('end', () => done({ status: res.statusCode ?? 0, headers: res.headers, text }));
      },
    );
    req.on('error', fail);
    req.end(JSON.stringify(init));
  });
}

describe('the settings', () => {
  it('are local with nothing set', () => {
    const s = readSettings({});
    expect(s).toEqual({ host: '127.0.0.1', port: 3007, publicHost: null, secret: null, perMinute: 300 });
    expect(endpointPath(s)).toBe('/mcp');
  });

  it('refuse to listen beyond this machine without the secret', () => {
    expect(() => readSettings({ MCP_HOST: '0.0.0.0' })).toThrow(/MCP_SECRET is not set/);
    expect(() => readSettings({ MCP_PUBLIC_HOST: 'mcp.example.org' })).toThrow(/MCP_SECRET is not set/);
    expect(() => readSettings({ MCP_HOST: '0.0.0.0', MCP_SECRET: '' })).toThrow(/MCP_SECRET is not set/);
  });

  it('refuse a secret that is short or would not fit in an address', () => {
    expect(() => readSettings({ MCP_SECRET: 'short' })).toThrow(/at least 32/);
    expect(() => readSettings({ MCP_SECRET: `${'a'.repeat(40)}/b` })).toThrow(/at least 32/);
  });

  it('refuse a host name written as an address, and a limit that is not a number', () => {
    expect(() => readSettings({ MCP_PUBLIC_HOST: 'https://mcp.example.org', MCP_SECRET: SECRET })).toThrow(
      /host name only/,
    );
    expect(() => readSettings({ MCP_RATE_PER_MINUTE: 'many' })).toThrow(/MCP_RATE_PER_MINUTE/);
    expect(() => readSettings({ MCP_PORT: 'x' })).toThrow(/MCP_PORT/);
  });

  it('put the secret in the path', () => {
    const s = readSettings({ MCP_HOST: '0.0.0.0', MCP_PUBLIC_HOST: 'MCP.example.org', MCP_SECRET: SECRET });
    expect(s.publicHost).toBe('mcp.example.org');
    expect(endpointPath(s)).toBe(`/mcp/${SECRET}`);
  });
});

describe('the limit', () => {
  it('lets through so many in a minute, then says how long to wait, and starts again with the next minute', () => {
    let t = 60_000 * 10 + 15_000; // 15 seconds into a minute
    const wait = limiter(2, () => t);
    expect(wait()).toBe(0);
    expect(wait()).toBe(0);
    expect(wait()).toBe(45);
    t += 45_000;
    expect(wait()).toBe(0);
  });
});

describe('the local way', () => {
  it('answers a real client at /mcp', async () => {
    const base = await start({});
    const client = new Client({ name: 'claude-ai', version: '1' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)));
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(['read_item', 'read_thread', 'search_discussions', 'search_items']);
    await client.close();
  });

  it('refuses a request under a foreign host name, and has no way in by GET', async () => {
    const base = await start({});
    expect((await post(`${base}/mcp`, { host: 'evil.example' })).status).toBe(403);
    expect((await fetch(`${base}/mcp`)).status).toBe(405);
  });
});

describe('the public way', () => {
  const settings = { host: '0.0.0.0', publicHost: 'mcp.example.org', secret: SECRET };

  it('answers a real client at the secret address', async () => {
    const base = await start(settings);
    const client = new Client({ name: 'claude-ai', version: '1' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp/${SECRET}`)));
    const result = await client.callTool({ name: 'search_items', arguments: { query: 'storm' } });
    expect(result.isError).toBeFalsy();
    await client.close();
  });

  it('answers a wrong or missing secret like a page that does not exist', async () => {
    const base = await start(settings);
    for (const path of ['/mcp', '/mcp/', `/mcp/${'b'.repeat(64)}`, `/mcp/${SECRET}x`, `/mcp/${SECRET.slice(1)}`]) {
      const res = await post(`${base}${path}`);
      expect(res.status, path).toBe(404);
      expect(res.text, path).not.toContain(SECRET);
    }
    expect((await fetch(`${base}/mcp/wrong`)).status).toBe(404);
    expect((await post(`${base}/mcp/${SECRET}`)).status).toBe(200);
  });

  it('answers under its public name, the one the reverse proxy passes on, and under no other, even with the secret', async () => {
    const base = await start(settings);
    expect((await post(`${base}/mcp/${SECRET}`, { host: 'mcp.example.org' })).status).toBe(200);
    expect((await post(`${base}/mcp/${SECRET}`, { host: 'other.example.org' })).status).toBe(403);
  });

  it('answers 429 with the seconds to wait once the minute is used up, and does not count a wrong secret', async () => {
    const base = await start({ ...settings, perMinute: 2 }, () => 60_000 * 10 + 15_000);
    await post(`${base}/mcp/wrong`);
    await post(`${base}/mcp/wrong`);
    expect((await post(`${base}/mcp/${SECRET}`)).status).toBe(200);
    expect((await post(`${base}/mcp/${SECRET}`)).status).toBe(200);
    const res = await post(`${base}/mcp/${SECRET}`);
    expect(res.status).toBe(429);
    expect(res.headers['retry-after']).toBe('45');
  });

  it('has a health answer that needs no secret and says nothing', async () => {
    const base = await start(settings);
    const res = await fetch(`${base}/health`);
    expect(await res.json()).toEqual({ ok: true });
  });
});
