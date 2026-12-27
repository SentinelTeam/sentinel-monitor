# The terminal reader

The reading API's lists in a terminal, with the keys of eye-of-sauron's client. It only reads the API (`api/app.ts`): it has no access to the database.

```
pnpm tui login https://<the site>    # once: sign this terminal in
pnpm tui
```

On a developer's machine, with the API running there (`pnpm api:dev`), `pnpm tui` alone is enough.

## Signing in

`pnpm tui login https://<the site>` prints a code and opens a page of the site. Sign in there if you are not, check that the page shows the same code, and approve. The terminal is then signed in as you, with your role, and `pnpm tui` reads from the site.

```
To sign in, open this page in a browser where you are signed in to the site:
  https://<the site>/device?user_code=UMCAH444
and approve it if it shows this code:  UMCA-H444
Waiting for you to approve it (Ctrl+C gives up)…
Signed in to https://<the site> as ana@example.org (analyst). pnpm tui now reads from there.
```

- The sign-in is kept in `~/.local/state/sentinel-monitor/tui-login.json`, readable by you only. It is a session like the browser's: it ends after a week without use, when an administrator bans you, or with `pnpm tui logout`.
- Approve a code only if you asked for it yourself: whoever holds the terminal that asked reads what you can read.
- The site must be `https` (plain `http` only on your own machine).

How it works: the API's side is in `api/auth/auth.ts`.


```
 1 Daily  2 Weekly  3 Countries  4 Possibly new
Daily digest 2026-11-24 · 64 items in 3 points · 1 read · 1 marked · Military
[ ]*military.1 9 Strikes on the capital | rss:ndtv | 2026-11-24
[ ]*military.1 8 Second report of strikes | r/worldnews | 2026-11-24
[x] military.2 6 Cities raise their alert | @someone | 2026-11-23
[ ] ai.1 5 A new model | rss:arstechnica | 2026-11-24
^/v: Navigate (1/64) | <>: Page (1/4) | Enter: Details | [ ]: Section | , .: Earlier/later | H: Help
```

On Daily a point lists its three most important items first, the ones the site shows under it; the rest have a `+` before the point (`+military.2`) and are dimmer, as the site folds them under "N more sources". `c` reads one part at a time, as eye-of-sauron's did with a cluster's central items and its outliers.

When the daily report found a better source for a point (an article from a good outlet, by a web search: `analyze/steps/better-sources.ts`), it is the first row of the point, with no importance and `(found by search)` after its site. It is the first source of the copy and of the image, and on Weekly it is what `o` opens for a storyline.

On Weekly the storylines of a desk come in blocks of similar ones: one subject after another, each block in its own colour, instead of the whole desk in order of severity with the subjects shuffled. `c` reads a whole block. It is eye-of-sauron's clustering (a vector per text, HDBSCAN, what is left over put with the nearest cluster), done by the API on the vectors already stored for each item (`api/weekly-digests/clusters.ts`). In a block the most severe come first, then the ones that only sit nearest to it, so a storyline that does not really belong is at the end of its block. The few storylines in no block follow the blocks, the most severe first. The top block is as the report has it, in white, with an empty line after it.

Every group opens with a header in its colour, as `── Military · block 2 of 27 · Yemen, Saudi Arabia · 14 storylines ──`: the top block, each block, what is left of a desk (`in no block`), and a desk without blocks. The name of a block is the regions most of its storylines are about, so it is a hint and not a title; in a desk about one country the blocks have the same name. The cursor passes over the headers, and the heading at the top of the screen says the same of the row it is on. A desk that is small or has nothing alike has no blocks, and `c` says so.

A row is `[x]` when read, `*` when marked for the export, then `group importance title | source | date`. Rows of one group share a colour, as eye-of-sauron's clusters did.

## Screens

| Screen | Rows | Group | Asks the API for |
|---|---|---|---|
| 1 Daily | the items of a daily digest, in the report's order | the point an item supports (`military.2`), coloured by desk | `/digests`, `/digests/:date` |
| 2 Weekly | the top storylines, then every storyline by desk, in blocks of similar ones; a storyline's page has its text with numbered source markers and the sources behind it, by daily point | the storyline's id, coloured by block | `/weekly-digests`, `/weekly-digests/:date?clusters=1` |
| 3 Countries | the countries of the map, the most severe first; Enter lists a country's top items | the level (critical, high, medium, low) | `/map`, `/map/:code` |
| 4 Possibly new | the kept items nothing earlier resembles, each with its closest earlier item | the kind of item | `/possibly-new` |

## Two marks

- **Read** (`[x]`, key `x`) is eye-of-sauron's "processed": it says an item has been looked at, and `r` hides those.
- **Marked** (`*`, key `m`) is the reading pages' "mark": it keeps a point (Daily) or a storyline (Weekly) for the export. The items of one point share the mark. Marking also reads the item under the cursor and, on the list, moves on to the next; taking the mark away leaves it read.

Marking, copying, writing and drawing an image need a sign-in (`pnpm tui login`), as on the site: each one is reported to the API and kept with your name (the table `reader_actions`), as a record of what readers found worth exporting. With nobody signed in those keys say so and do nothing. Reading needs nobody.

Other keys are reported too when you are signed in, and work the same when you are not: `s` (the minutes), and `x`, `c` and `Shift+X` (each item or storyline that becomes read, or stops being read), `f` (the expression typed and the items it took, as one action), `o`, `d` and the digits on an item's page (a source opened), and `Enter` (an item's page opened). On a developer's machine with the login off, everyone is signed in as the developer.

## Keys

Moving:

| Key | What it does |
|---|---|
| `1`–`4`, `Tab` | change screen |
| `↑` `↓` | move; on a page, scroll |
| `←` `→` | change page; on an item's page, the previous or next item |
| `]` `[` | the next / previous section: the desks of Daily and Weekly, and the top block of Weekly |
| `.` `,` | the next / previous day or week; on Countries and Possibly new a longer / shorter period (1, 3, 7, 14, 30 days) |
| `Enter` | an item's page. On a country: its items |
| `Esc`, `Backspace` | back |
| `b` | the report in brief; for a topic's weekly, with its key themes and bottom line |
| `t` | Weekly: the general report, or a topic's |
| `o` | open the source in the browser (for a storyline, its most important one); `d` opens the discussion (a Reddit post's own page) |
| `1`–`9` on a page | open the source a numbered marker `[n]` stands for |
| `/` | search the web for the title of the item, to find a better source for it (see below) |
| `h` | the keys |
| `q` | quit (asks first) |

Reviewing a report, as on the Daily and Weekly pages of the site. The text written is the pages' own (`frontend/reader/markdown.ts`): the headline, the text, the threat, and the three best sources.

| Key | What it does |
|---|---|
| `m` | mark the point or storyline, or take the mark away |
| `y` | copy it |
| `w` | write only this one as a `.md` file |
| `Shift+Y` | copy the marked of the day or week on screen (the day of Daily, the week of Weekly, the last days of the others), as one text grouped by threat. What is left marked from other days is not copied; `Shift+W` writes it all |
| `Shift+W` | write all the marked as one file, `sentinel-marked-<date>.md` |
| `Shift+M` | the marked ones, by threat. There: `a` writes all, `w` the weekly ones only, `d` the daily ones only, `y` copies those of the day or week on screen, `x` clears (asks first) |
| `Shift+F` | plain text or markdown, for the copies and the files (plain is how eye-of-sauron's notes file looked) |
| `s` | append it, as plain text, to the minutes file |
| `i` | write it as an image to share: a `.png` the size of a phone screen (4:5, what X shows whole on a phone), with the headline, the text, the best three sources and Sentinel's marks, in the style of the research briefs, and copies it to the clipboard to paste into a post. No date on it, so it can be posted whenever it fits. On an item that is not a point or a storyline, the item itself. Drawn by a Chrome or Chromium on this machine (`SENTINEL_CHROME` names one if it is not found), in about a second and without the network; with none, the page is written as `.html` to open and screenshot |
| `Shift+I` | the same, after editing its text: the headline, the text and the sources open as a text file in the editor (`VISUAL`, else `EDITOR`, else `nvim`), and the image is drawn from what is saved when the editor is quit. The first paragraph is the headline, the rest up to `Sources:` the text, and each line after it a source, as `label \| address`. Quit with an error (`:cq` in nvim) and nothing is drawn |

Reading:

| Key | What it does |
|---|---|
| `x` | read, or not read; `Shift+X` the whole page as read, and on a page that is all read, not read again |
| `c` | Daily: the main items of the point the cursor is on as read, or on a `+` row the rest of it, and go on to what follows; pressed on a part that is all read, not read again. Weekly: the same for the block of similar storylines the cursor is on |
| `r` | hide or show what is read; `Ctrl+R` loads the screen again |
| `f` | filter: read and hide the items whose title matches a regular expression (case ignored; `ANY(x)ANY(y)` for both words in any order) |

## Searching for a better source

`/` on an item, in the list or on its page, searches the web for its title and lists the results as `[site] title`. It is eye-of-sauron's `W`.

```
Search results for: Strikes on the capital
  [reuters.com] Strikes hit the capital overnight, officials say
  [apnews.com] What is known about the strikes on the capital
^/v: Navigate | Enter/O: Open in Browser | S: Save to Minutes | ESC: Back
```

| Key | What it does |
|---|---|
| `↑` `↓` | move |
| `Enter`, `o` | open the result in the browser |
| `s` | append it to the minutes file: the title of the result, the summary of the item, the address of the result. Then back |
| `Esc`, `Backspace` | back to where `/` was pressed |

The search is made by the API (`GET /web-search`, `api/web-search/`) with the server's `BRAVE_KEY`, so it needs the analyst role and no key on this machine. Each search costs about half a cent.

## What it keeps, and where

The API keeps none of this for a person (only the record of what was marked and exported, above), so all of it is files on this machine, in `~/.local/state/sentinel-monitor/` (or under `XDG_STATE_HOME`):

| File | What |
|---|---|
| `tui-read.json` | what is read. An item has the same mark on Daily, Countries and Possibly new. A mark is dropped after 90 days. |
| `tui-marked.json` | what is marked for the export, each with its text as it was when marked, so the export works whatever is on screen. The site keeps its own marks in the browser: the two lists do not meet. |
| `tui-format` | plain or markdown |
| `tui-login.json` | the sign-in: the site, the session's token, who it is. Readable by you only. |

What it writes elsewhere:

- **`w`, `Shift+W`, `i`** write to `EXPORT_FOLDER`, else to `~/Downloads`, else to the home folder. A file of the same name is replaced.
- **`s`** appends to `<MINUTES_FOLDER>/<year>-<ISO week>/own.md`, the file eye-of-sauron's client writes to.
- **`y`, `Shift+Y`** use the desktop's clipboard tool when there is one (`wl-copy`, `xclip`, `xsel`, `pbcopy`), else ask the terminal (OSC 52, which also works over ssh where the terminal allows it). The image `i` writes is copied with `wl-copy`, `xclip` or, on a Mac, `osascript`; the terminal cannot take an image, so over ssh it is only written.

## Settings

Read from the environment, or from the repo's `.env`.

| Variable | Meaning |
|---|---|
| `SENTINEL_API` | an API to read from directly, instead of the site signed in to: this machine's (`http://127.0.0.1:3006`, also the default when not signed in) or the server's through an ssh tunnel. |
| `SENTINEL_COOKIE` | with `SENTINEL_API` only: the `Cookie` header of a signed-in browser, should a screen answer 401. |
| `MINUTES_FOLDER` | where `s` saves. |
| `EXPORT_FOLDER` | where `w`, `Shift+W` and `i` write. Default `~/Downloads`. |
| `SENTINEL_CHROME` | the Chrome or Chromium that `i` draws with, when it is not one of the usual names (`google-chrome`, `chromium`, …) or places. |
| `VISUAL`, `EDITOR` | the editor `Shift+I` opens the text in; `nvim` when neither is set. |

## Files

| File | What is in it |
|---|---|
| `main.tsx` | draws the state with [Ink](https://github.com/vadimdemedes/ink) and loads what it asks for |
| `state.ts` | what is on screen, and what each key does to it |
| `views.ts` | asks the API for a screen, directly or through the site signed in to |
| `login.ts` | `pnpm tui login` and `logout` |
| `rows.ts` | turns the API's answers into rows and pages; the text of the export comes from `frontend/reader/` |
| `card.ts` | the image `i` writes: a point or storyline as a page in the style of the research briefs |
| `fonts.ts`, `fonts/` | the card's faces (Bebas Neue, IBM Plex Sans and Mono, under the Open Font License), embedded in the page so it draws offline |
| `local.ts` | the files of this machine, the minutes file, the export, the clipboard, the browser, the drawing of a card and the editing of its text |
| `fixtures.ts` | small answers of the API, checked against `api/schemas.ts`, for the tests |
