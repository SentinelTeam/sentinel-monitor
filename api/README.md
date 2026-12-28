# api

The reading API: everything the pages in `frontend/` show, as JSON. The pages never read the database; they ask here. It is an [Express](https://expressjs.com) app, with [Zod](https://zod.dev) for the shapes, plain SQL for the data and [Better Auth](https://www.better-auth.com) for the login.

## One request

```mermaid
flowchart LR
  P[frontend page] -->|request + cookie| G{"gate<br/>auth/access.ts"}
  G -->|not signed in| E1[401]
  G -->|role too low| E2[403]
  G --> R["routes.ts<br/>address to handler"]
  R --> H["controller.ts<br/>checks the input"]
  H -->|bad input| E3[400]
  H --> S["store.ts<br/>reads the database"]
  S --> C{"schemas.ts<br/>checks the answer"}
  C -->|wrong shape| E4[500]
  C --> J[JSON]
```

- **The gate decides who may call what, in one place.** [auth/access.ts](auth/access.ts) maps a method and a path to the least role allowed. A route never checks a role itself, and a new kind of change is refused until it is opened there.
- **Every answer is checked against its schema before it is sent.** A wrong shape is a 500, and the log says which field, so the API and the pages cannot drift apart quietly.
- **A store is an interface.** [main.ts](main.ts) passes the database ones; a test passes a fake. A store left out is an empty one, so the route still answers.

## Layout

One folder per address, each with the same four files. A feature may add files for logic of its own (`map/level.ts`, `models/hosts.ts`), and `twitter/` has two stores, one for the accounts and one for the asks.

| File            | What it holds                                                              |
| --------------- | -------------------------------------------------------------------------- |
| `routes.ts`     | The addresses, each pointing at a handler of the controller.               |
| `controller.ts` | The handlers: check the input, call the store, check the answer.           |
| `store.ts`      | Where the data comes from: the interface, the database one, the empty one. |
| `schemas.ts`    | The shapes the feature answers with.                                       |

Tests are in the feature's `tests/` folder: `routes.test.ts` calls the routes over HTTP with a fake store, so it covers the controller too; `store.int.test.ts` runs the SQL against a real database.

Outside the features:

- [main.ts](main.ts) starts the server with the database stores.
- [app.ts](app.ts) builds the app: the login's routes, the gate, one router per feature, the errors.
- [schemas.ts](schemas.ts) gathers every feature's schemas. It is what the pages import.
- [auth/](auth/) is the login, the roles and the gate.
- [lib/](lib/) is what features share.

## Features

| Address                               | Folder                                   | Page                 | Least role                              | Changes data |
| ------------------------------------- | ---------------------------------------- | -------------------- | --------------------------------------- | ------------ |
| `/digests`                            | [digests/](digests/)                     | Digest               | nobody: open                            | no           |
| `/weekly-digests`                     | [weekly-digests/](weekly-digests/)       | Digest, weekly       | nobody: open                            | no           |
| `/forecast-questions`                 | [forecast-questions/](forecast-questions/) | Digest, questions  | nobody to read, analyst to rate         | yes          |
| `/forecast-questions/scores`, `/forecast-questions/models` | [forecast-questions/](forecast-questions/) | Forecasting, performance | nobody to read | no         |
| `/reader-actions`                     | [reader-actions/](reader-actions/)       | Digest, weekly; the terminal reader | reader to write, nothing to read | yes          |
| `/map`                                | [map/](map/)                             | Map                  | nobody: open                            | no           |
| `/trends`                             | [trends/](trends/)                       | Trends               | nobody: open                            | no           |
| `/possibly-new`                       | [possibly-new/](possibly-new/)           | Signals              | nobody: open                            | no           |
| `/possibly-new-chan`                  | [possibly-new/](possibly-new/)           | Signals, 4chan       | analyst                                 | no           |
| `/country-leads`                      | [country-leads/](country-leads/)         | Signals, Countries   | analyst                                 | no           |
| `/items`                              | [items/](items/)                         | Research, Browse     | analyst                                 | no           |
| `/lookups`                            | [lookups/](lookups/)                     | Research             | analyst                                 | yes          |
| `/research`                           | [research/](research/)                   | Research             | analyst                                 | yes          |
| `/web-search`                         | [web-search/](web-search/)               | the terminal reader  | analyst                                 | no           |
| `/twitter/asks`                       | [twitter/](twitter/)                     | Research             | analyst                                 | yes          |
| `/twitter/lists`, `/twitter/accounts` | [twitter/](twitter/)                     | Settings             | analyst to read lists, admin otherwise  | yes          |
| `/models`                             | [models/](models/)                       | Settings, Analysis   | admin                                   | no           |
| `/analysis-settings`                  | [analysis-settings/](analysis-settings/) | Settings, Analysis   | admin                                   | yes          |
| `/users`                              | [users/](users/)                         | Settings, Users      | admin                                   | yes          |
| `/me`                                 | [auth/](auth/)                           | every page           | reader                                  | no           |
| `/api/auth/...`                       | Better Auth's own handler                | sign in, sign out, a terminal's code | nobody: open                            | yes          |
| `/health`                             | [app.ts](app.ts)                         |                      | nobody: open                            | no           |

The roles, from least to most, are reader, analyst and admin ([auth/roles.ts](auth/roles.ts)). The exact routes of a feature are listed at the top of its `routes.ts`.

Lookups, research and asks only queue the work and show its progress. The workers that do it are in [analyze/](../analyze/).

The API is not a package of its own: it imports the settings and a few helpers from `analyze/`, and the database client from `store/`.

## Running it

```
pnpm api:dev      # restarts on changes, on http://127.0.0.1:3006
pnpm api:start    # as the server runs it
```

It needs `DATABASE_URL` in `.env`. The login is on unless `AUTH_MODE=off` on a machine that also says `NODE_ENV=development` (`pnpm api:dev` does): then everyone is an administrator. With the login on it needs `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL` and the Google settings; see [Reverse proxy and login](../deploy/README.md#reverse-proxy-and-login). `API_PORT` and `API_HOST` change where it listens.

Everyone who signs in starts as a reader. The first administrator is made by hand, with `pnpm user:role you@example.com admin`; after that, roles are changed in Settings → Users.

A request that fails answers `500` with "internal error", and the error itself is in the log. Under `pnpm api:dev` the answer carries the error's text.

## Tests

```
pnpm test                # the routes, with fake stores: no database
pnpm test:db             # start the throwaway test database
pnpm test:integration    # the stores, against it
```

## Adding a feature

1. Make a folder named after the address, with `schemas.ts`, `store.ts`, `controller.ts` and `routes.ts`, and a `tests/` folder.
2. Export the schemas from [schemas.ts](schemas.ts), so the pages can import them.
3. Add the store to `AppOptions` and mount the router in [app.ts](app.ts). Pass the database store in [main.ts](main.ts).
4. Say who may call it in [auth/access.ts](auth/access.ts), and add a row to its test.
5. Add a row to the table above.
