# mcp

An MCP server: it lets an assistant that speaks the [Model Context Protocol](https://modelcontextprotocol.io) search what Sentinel collected. The aim is that Claude's Research (and other research assistants) can use our data from inside their own research, instead of our own research tool competing with theirs.

```
 Claude Research ─┐
 Claude Code     ─┼──▶  this server (4 read-only tools)  ──▶  the database
 others          ─┘
```

It runs in two ways. Locally it listens on this machine only, with no login. On the internet its address holds a secret, and that secret is the only lock.

## Tools

All four only read.

| Tool | What it does | Arguments |
|---|---|---|
| `search_items` | The kept items (news, posts, tweets), by meaning and by words: a summary, the source, the date, the address | `query`, `days` (1 to 30, default 7) |
| `search_discussions` | What people wrote, unreviewed: Reddit posts, tweets, 4chan opening posts, by words | `query`, `days`, `source`, `scope` |
| `read_thread` | A post and what was said under it | `thread`, as a `search_discussions` result gives it (`reddit:12`) |
| `read_item` | The text of an item, not its summary | `key`, as `search_items` gives it (`n12`); `offset` to read on in a long text |

They run the same searches as our own research (`analyze/research/tools.ts`). The difference is that a call here stands alone: nothing is remembered between calls, so an item is named by its key and a thread by a reference that stays true.

## Running it

Prerequisites: `.env` with `DATABASE_URL` and `OPENROUTER_API_KEY` (a search of the items turns the query into a vector, which costs a fraction of a cent and is recorded in `llm_spend` under the stage `connector`).

```
pnpm mcp          # http://127.0.0.1:3007/mcp   (MCP_PORT changes the port)
```

Connect Claude Code to it:

```
claude mcp add --transport http sentinel http://127.0.0.1:3007/mcp
```

Then ask it something that needs the collection, for example "Using the sentinel tools, what did people on Reddit say about the storm in Paraguay this week?".

## On the internet

Claude's Research runs in Anthropic's cloud, so it only reaches a server with a public HTTPS address. The steps for a server are in [deploy/README.md](../deploy/README.md#mcp-server). In short:

```
 Claude ──HTTPS──▶ reverse proxy ──▶ this server
          https://<MCP_PUBLIC_HOST>/mcp/<MCP_SECRET>
```

| Setting | What it does |
|---|---|
| `MCP_PUBLIC_HOST` | The host name the server answers to. A request under any other name is refused. |
| `MCP_SECRET` | The secret part of the address, 32 characters or more. A request without it gets `404`. |
| `MCP_RATE_PER_MINUTE` | The most requests answered in a minute, all callers together (default 300). Above it the answer is `429`. |
| `MCP_HOST`, `MCP_PORT` | Where it listens (defaults `127.0.0.1` and `3007`). |

The server refuses to start when it would listen beyond this machine without `MCP_SECRET`.

Why a secret in the address: a Claude connector accepts a server with no sign-in or one with OAuth, and has no field for a fixed password. The secret address is a server with no sign-in that strangers cannot find. Its weakness is that it is one secret for everyone: nobody is told apart, and locking one person out means changing it for all. A sign-in per person needs OAuth.

## What Claude's Research needs, and where this stands

From Anthropic's connector documentation ([building a connector](https://claude.com/docs/connectors/building), [custom connectors](https://support.claude.com/en/articles/11175166-about-custom-connectors-remote-mcp)). The first group is checked by `tests/server.test.ts` on every run.

| Requirement | State |
|---|---|
| Streamable HTTP (a server that speaks only over a terminal is not used by Research) | Done |
| Tools that only read, each declaring `readOnlyHint` | Done |
| Every tool has a title and a name of 64 characters or fewer | Done |
| A result under about 150,000 characters | Done: the longest possible is under 60,000 |
| An answer within 240 seconds | Done by design: the slowest search gives up on a source after 45 seconds |
| Reachable from the internet over HTTPS on port 443 | Done, through the reverse proxy ([On the internet](#on-the-internet)) |
| A server with no sign-in, or with OAuth | Done: no sign-in, behind a secret address. **Not yet**: OAuth, a sign-in per person |
| A limit on how many calls are answered (Research sends many in a row) | Done: `MCP_RATE_PER_MINUTE`, for all callers together |

Research on Claude's phone apps does not use connectors; the web and desktop apps do.

## Files

| File | What it is |
|---|---|
| `tools.ts` | The four tools: their descriptions, arguments, and what they return |
| `server.ts` | Registers them as an MCP server |
| `app.ts` | The HTTP side: the settings, the secret address, the limit |
| `main.ts` | The entry point (`pnpm mcp`) |
| `tests/server.test.ts` | A real MCP client against the server, with the searches faked |
| `tests/app.test.ts` | The same over real HTTP: the secret address, the host name, the limit |
