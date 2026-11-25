# The terminal reader

The reading API's lists in a terminal, with the keys of eye-of-sauron's client. It only reads the API (`api/app.ts`): it has no access to the database.

```
pnpm api:dev    # the API, in another terminal
pnpm tui
```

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

A row is `[x]` when read, `*` when marked for the export, then `group importance title | source | date`. Rows of one group share a colour, as eye-of-sauron's clusters did.

## Screens

| Screen | Rows | Group | Asks the API for |
|---|---|---|---|
| 1 Daily | the items of a daily digest, in the report's order | the point an item supports (`military.2`), coloured by desk | `/digests`, `/digests/:date` |
| 2 Weekly | the top storylines, then every storyline by desk; a storyline's page has its text with numbered source markers and the sources behind it, by daily point | the storyline's id, coloured by desk | `/weekly-digests`, `/weekly-digests/:date` |
| 3 Countries | the countries of the map, the most severe first; Enter lists a country's top items | the level (critical, high, medium, low) | `/map`, `/map/:code` |
| 4 Possibly new | the kept items nothing earlier resembles, each with its closest earlier item | the kind of item | `/possibly-new` |

## Two marks

- **Read** (`[x]`, key `x`) is eye-of-sauron's "processed": it says an item has been looked at, and `r` hides those.
- **Marked** (`*`, key `m`) is the reading pages' "mark": it keeps a point (Daily) or a storyline (Weekly) for the export. The items of one point share the mark.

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
| `h` | the keys |
| `q` | quit (asks first) |

Reviewing a report, as on the Daily and Weekly pages of the site. The text written is the pages' own (`frontend/reader/markdown.ts`): the headline, the text, the threat, and the three best sources.

| Key | What it does |
|---|---|
| `m` | mark the point or storyline, or take the mark away |
| `y` | copy it |
| `w` | write only this one as a `.md` file |
| `Shift+Y` | copy all the marked, as one text grouped by threat |
| `Shift+W` | write all the marked as one file, `sentinel-marked-<date>.md` |
| `Shift+M` | the marked ones, by threat. There: `a` writes all, `w` the weekly ones only, `d` the daily ones only, `y` copies all, `x` clears (asks first) |
| `Shift+F` | plain text or markdown, for the copies and the files (plain is how eye-of-sauron's notes file looked) |
| `s` | append it, as plain text, to the minutes file |

Reading:

| Key | What it does |
|---|---|
| `x` | read, or not read; `Shift+X` the whole page as read, and on a page that is all read, not read again |
| `c` | Daily: the main items of the point the cursor is on as read, or on a `+` row the rest of it, and go on to what follows; pressed on a part that is all read, not read again |
| `r` | hide or show what is read; `Ctrl+R` loads the screen again |
| `f` | filter: read and hide the items whose title matches a regular expression (case ignored; `ANY(x)ANY(y)` for both words in any order) |

## What it keeps, and where

The API stores nothing about a person, so all of this is files on this machine, in `~/.local/state/sentinel-monitor/` (or under `XDG_STATE_HOME`):

| File | What |
|---|---|
| `tui-read.json` | what is read. An item has the same mark on Daily, Countries and Possibly new. A mark is dropped after 90 days. |
| `tui-marked.json` | what is marked for the export, each with its text as it was when marked, so the export works whatever is on screen. The site keeps its own marks in the browser: the two lists do not meet. |
| `tui-format` | plain or markdown |

What it writes elsewhere:

- **`w`, `Shift+W`** write to `EXPORT_FOLDER`, else to `~/Downloads`, else to the home folder. A file of the same name is replaced.
- **`s`** appends to `<MINUTES_FOLDER>/<year>-<ISO week>/own.md`, the file eye-of-sauron's client writes to.
- **`y`, `Shift+Y`** use the desktop's clipboard tool when there is one (`wl-copy`, `xclip`, `xsel`, `pbcopy`), else ask the terminal (OSC 52, which also works over ssh where the terminal allows it).

## Settings

Read from the environment, or from the repo's `.env`.

| Variable | Meaning |
|---|---|
| `SENTINEL_API` | where the API is. Default `http://127.0.0.1:3006`. It has to be the API itself: the site's `/api` passes on only the calls its pages make from the browser (`frontend/lib/forward.ts`), not the digests, the map or possibly new. |
| `SENTINEL_COOKIE` | the `Cookie` header of a signed-in browser, should a screen answer 401. What the TUI shows is open to anyone, so it is normally not needed. |
| `MINUTES_FOLDER` | where `s` saves. |
| `EXPORT_FOLDER` | where `w` and `Shift+W` write. Default `~/Downloads`. |

## Files

| File | What is in it |
|---|---|
| `main.tsx` | draws the state with [Ink](https://github.com/vadimdemedes/ink) and loads what it asks for |
| `state.ts` | what is on screen, and what each key does to it |
| `views.ts` | asks the API for a screen |
| `rows.ts` | turns the API's answers into rows and pages; the text of the export comes from `frontend/reader/` |
| `local.ts` | the files of this machine, the minutes file, the export, the clipboard, the browser |
| `fixtures.ts` | small answers of the API, checked against `api/contract.ts`, for the tests |
