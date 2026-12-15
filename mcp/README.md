# mcp

An MCP server: it lets an assistant that speaks the [Model Context Protocol](https://modelcontextprotocol.io) search what Sentinel collected. The aim is that Claude's Research (and other research assistants) can use our data from inside their own research, instead of our own research tool competing with theirs.

```
 Claude Research ─┐
 Claude Code     ─┼──▶  this server (4 read-only tools)  ──▶  the database
 others          ─┘
```

This is the local version: it listens on this machine only and asks for no login. Do not put it on the internet as it is.

## Tools

All four only read.

| Tool | What it does | Arguments |
|---|---|---|
| `search_items` | The kept items (news, posts, tweets), by meaning and by words: a summary, the source, the date, the address | `query`, `days` (1 to 30, default 7) |
| `search_discussions` | What people wrote, unreviewed: Reddit posts, tweets, 4chan opening posts, by words | `query`, `days`, `source`, `scope` |
| `read_thread` | A post and what was said under it | `thread`, as a `search_discussions` result gives it (`reddit:12`) |
| `read_item` | The text of an item, not its summary | `key`, as `search_items` gives it (`n12`) |

They run the same searches as our own research (`analyze/research/tools.ts`). The difference is that a call here stands alone: nothing is remembered between calls, so an item is named by its key and a thread by a reference that stays true.

## Running it

Prerequisites: `.env` with `DATABASE_URL` and `OPENROUTER_KEY` (a search of the items turns the query into a vector, which costs a fraction of a cent and is recorded in `llm_spend` under the stage `connector`).

```
pnpm mcp          # http://127.0.0.1:3007/mcp   (MCP_PORT changes the port)
```

Connect Claude Code to it:

```
claude mcp add --transport http sentinel http://127.0.0.1:3007/mcp
```

Then ask it something that needs the collection, for example "Using the sentinel tools, what did people on Reddit say about the storm in Paraguay this week?".

## What Claude's Research needs, and where this stands

From Anthropic's connector documentation ([building a connector](https://claude.com/docs/connectors/building), [custom connectors](https://support.claude.com/en/articles/11175166-about-custom-connectors-remote-mcp)). The first group is checked by `tests/server.test.ts` on every run.

| Requirement | State |
|---|---|
| Streamable HTTP (a server that speaks only over a terminal is not used by Research) | Done |
| Tools that only read, each declaring `readOnlyHint` | Done |
| Every tool has a title and a name of 64 characters or fewer | Done |
| A result under about 150,000 characters | Done: the longest possible is under 30,000 |
| An answer within 240 seconds | Done by design: the slowest search gives up on a source after 45 seconds |
| Reachable from the internet over HTTPS on port 443 | **Not yet**: local only |
| A login (a server with none is accepted by Claude, but then anyone with the address can search) | **Not yet** |
| A limit on how many calls a user may make (Research sends many in a row) | **Not yet** |

Research on Claude's phone apps does not use connectors; the web and desktop apps do.

## Files

| File | What it is |
|---|---|
| `tools.ts` | The four tools: their descriptions, arguments, and what they return |
| `server.ts` | Registers them as an MCP server |
| `main.ts` | The HTTP entry point (`pnpm mcp`) |
| `tests/server.test.ts` | A real MCP client against the server, with the searches faked |
