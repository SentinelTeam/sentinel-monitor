// The MCP server over HTTP: lets an assistant that speaks the Model Context Protocol (Claude, Claude Code, others) search what we collected.
// What it offers and how to connect: mcp/README.md.
// Run: pnpm mcp
// This is the local version: it listens on this machine only and asks for no login. It must not be put on the internet as it is.
import 'dotenv/config';
import { createMcpExpressApp } from '@modelcontextprotocol/sdk/server/express.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { NOVELTY } from '../analyze/config';
import { recordSpend } from '../analyze/lib/spend';
import { buildServer } from './server';

const port = Number(process.env.MCP_PORT ?? 3007);
const HOST = '127.0.0.1';

// Bound to this machine, and the library refuses a request whose Host header is not this machine (a web page cannot reach it through the browser).
const app = createMcpExpressApp({ host: HOST });
const spend = recordSpend('connector', NOVELTY.model);

// "Streamable HTTP", without sessions: every request stands alone, with a server and a transport of its own. Any number of copies can run, and
// nothing is lost in a restart. This is the transport Claude's connectors use; a server that only speaks over a terminal is not seen by Research.
app.post('/mcp', async (req, res) => {
  const server = buildServer({ onUsage: spend });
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
const notAllowed = (_req: unknown, res: { status: (n: number) => { json: (b: unknown) => void } }) =>
  res.status(405).json({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed.' }, id: null });
app.get('/mcp', notAllowed);
app.delete('/mcp', notAllowed);

app.listen(port, HOST, () => console.log(`MCP server on http://${HOST}:${port}/mcp (this machine only, no login)`));
