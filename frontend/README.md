# frontend

The pages people read: the daily and weekly digest, the map, the signals, research and the settings. It is a [Next.js](https://nextjs.org) app (App Router, React server components) and its own package in the pnpm workspace. It has no database and no secrets: everything it shows comes from the reading API in [api/](../api/).

## One page, one change

```mermaid
flowchart LR
  B[browser] -->|page + cookie| X{"proxy.ts<br/>is there a session cookie?"}
  X -->|no, and the page needs a person| L["/login"]
  X --> P["a page<br/>app/ and its feature folder"]
  P -->|"lib/api.ts<br/>request + cookie"| A[("reading API<br/>api/")]
  B -->|"a change or a search<br/>lib/browserApi.ts"| F["app/api/[...path]<br/>lib/forward.ts"]
  F -->|request + cookie| A
```

- **Pages never read the database.** A page is rendered on the server and asks the API for what it shows ([lib/api.ts](lib/api.ts)). The shapes are the API's own schemas, imported from [api/schemas.ts](../api/schemas.ts).
- **The browser never reaches the API directly.** What a person does on a page (start a research run, add an account, filter Browse) goes to this app's own `/api/...` address, which passes it on unchanged ([lib/forward.ts](lib/forward.ts)).
- **The API decides who may do what.** This app only passes the browser's cookie on. [proxy.ts](proxy.ts) looks for a session cookie and sends a person without one to the login; [lib/roles.ts](lib/roles.ts) decides what the menu offers. Neither is the real check, and a test fails if the menu and the API disagree.
- **State lives in the address.** A period, a filter or a date is in the URL, so any view can be sent to someone and a reload keeps it.

## Pages

| Menu     | Tab            | Address                                 | Folder                         | Least role   |
| -------- | -------------- | --------------------------------------- | ------------------------------ | ------------ |
| Digest   | daily          | `/digest`, `/digest/2026-01-31`         | [reader/](reader/)             | nobody: open |
| Digest   | weekly         | `/digest/week`, `/digest/ai/week`       | [reader/](reader/)             | nobody: open |
| Digest   | questions      | `/digest/questions`                     | [reader/](reader/)             | nobody: open |
| Map      |                | `/map`                                  | [map/](map/)                   | nobody: open |
| Trends   |                | `/trends`                               | [trends/](trends/)             | nobody: open |
| Signals  | Possibly new   | `/possibly-new`                         | [possibly-new/](possibly-new/) | nobody: open |
| Signals  | 4chan, unrated | `/possibly-new/chan`                    | [possibly-new/](possibly-new/) | analyst      |
| Signals  | Countries      | `/countries`                            | [countries/](countries/)       | analyst      |
| Research | Research       | `/research`, `/research/14`             | [ask/](ask/)                   | analyst      |
| Research | Quick lookup   | `/research?mode=lookup`                 | [ask/](ask/)                   | analyst      |
| Research | Tweet lists    | `/research?mode=tweets`                 | [ask/](ask/)                   | analyst      |
| Research | Browse         | `/browse`                               | [browse/](browse/)             | analyst      |
| Settings |                | `/settings`, `/settings/users`, ...     | [settings/](settings/)         | admin        |
|          |                | `/login`, `/no-access`                  | [auth/](auth/)                 |              |

Settings is opened from the account menu, the initials at the end of the bar. Research, Quick lookup and Tweet lists only queue the work and show its progress; the workers that do it are in [analyze/](../analyze/).

## Layout

- [app/](app/) holds the routes and nothing else: each `page.tsx` reads the address and hands over to a component of a feature folder. [app/globals.css](app/globals.css) is the one stylesheet.
- **One folder per feature** (`reader/`, `map/`, `ask/`, `browse/`, ...). In each, the components are `.tsx`, and what can be decided without a screen (parsing an address, grouping, formatting, building markdown) is a plain `.ts` file with its `.test.ts` beside it.
- [lib/](lib/) is what the features share: the two ways to the API, the session, the roles, dates and numbers.
- [reader/Header.tsx](reader/Header.tsx) is the menu of every page.
- [proxy.ts](proxy.ts) runs before every request (Next's proxy, the former middleware).

## Running it

```
pnpm api:dev         # the reading API, on http://127.0.0.1:3006
pnpm frontend:dev    # the pages, on http://localhost:3005
```

Both are run from the repository root. Next reads its own env files from this folder (`frontend/.env.local`), not the root `.env`.

| Variable          | What for                                                                                           | Default                 |
| ----------------- | -------------------------------------------------------------------------------------------------- | ----------------------- |
| `API_URL`         | Where the reading API is.                                                                          | `http://127.0.0.1:3006` |
| `BETTER_AUTH_URL` | The public address of the site, to send a person to the login from behind a reverse proxy.         | the request's address   |
| `AUTH_MODE`       | `off` turns the login off, on a developer's machine only (`next dev`). The API needs the same.     | on                      |

With the login on, signing in needs the Google settings of the API: see [Reverse proxy and login](../deploy/README.md#reverse-proxy-and-login). To look around without them, start both with `AUTH_MODE=off`, and everyone is an administrator.

`pnpm frontend:build` and `pnpm frontend:start` are what the server runs. The build downloads the three typefaces from Google Fonts, so it needs the network.

## Checks

```
pnpm test                          # unit tests of every package, this one included
pnpm --filter frontend typecheck   # the types of this package
pnpm lint
```

`next build` does not check types (`ignoreBuildErrors` in [next.config.ts](next.config.ts)): the typecheck above is the one check, and CI runs it before the build.

## Adding a page

1. Add the address to the API first, with its schema and its role ([api/README.md](../api/README.md#adding-a-feature)).
2. Add a function for it in [lib/api.ts](lib/api.ts) (read on the server) or [lib/browserApi.ts](lib/browserApi.ts) (asked from the browser).
3. Write the component in a feature folder, and a `page.tsx` under [app/](app/) that hands the address to it.
4. Put it in the menu: a tab of Signals ([signals/SignalsTabs.tsx](signals/SignalsTabs.tsx)) or of Research ([ask/ResearchTabs.tsx](ask/ResearchTabs.tsx)), or a new item in [reader/Header.tsx](reader/Header.tsx) and [lib/roles.ts](lib/roles.ts).
5. If the page needs a person, add its address to `MEMBERS_ONLY` in [proxy.ts](proxy.ts).

This version of Next.js differs from older ones in places; its guides are in `node_modules/next/dist/docs/`.
