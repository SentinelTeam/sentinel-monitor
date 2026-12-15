// The MCP server over HTTP: lets an assistant that speaks the Model Context Protocol (Claude, Claude Code, others) search what we collected.
// What it offers, how to connect and how to put it on the internet: mcp/README.md.
// Run: pnpm mcp
import 'dotenv/config';
import { NOVELTY } from '../analyze/config';
import { recordSpend } from '../analyze/lib/spend';
import { buildApp, readSettings, type Settings } from './app';

let settings: Settings;
try {
  settings = readSettings(process.env);
} catch (e) {
  console.error(`[mcp] ${(e as Error).message}`);
  process.exit(1);
}

const app = buildApp(settings, { onUsage: recordSpend('connector', NOVELTY.model) });
// The secret part of the address is never printed: logs are read by more people than the address is given to.
const where = settings.secret
  ? `https://${settings.publicHost ?? '<your host name>'}/mcp/<MCP_SECRET>`
  : `http://${settings.host}:${settings.port}/mcp (this machine only, no login)`;
app.listen(settings.port, settings.host, () =>
  console.log(`MCP server listening on ${settings.host}:${settings.port}. Address for an assistant: ${where}`),
);
