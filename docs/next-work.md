# Next work

From the manager's notes on a week of using the digest (2026-10-12). These are requests, not decisions: nothing here is designed yet. The state of what exists is in [status.md](status.md).

Each item says what was asked, what already exists in the repo, and what is open. Items are grouped by theme, not ordered by priority; the order is for the owner to set.

## 1. Reading faster

The digest is read item by item, so the asks are about moving quickly and taking items out.

| Ask | What exists | Open |
|---|---|---|
| Shortcuts to go quickly from one title to the next | **Done 2026-10-15**, on the daily digest and on the weekly ones (general and AI): `j`/`k` next and previous point or storyline, `o` opens its first source in a new tab, `m` marks, `c` copies as markdown, `d` downloads only that one, `shift+D` downloads all the marked ones, `e` opens or closes what is folded in it, `?` lists the keys, `esc` clears the selection. The selected one has a bar on its left edge. The keys are listed in their own keyboard icon beside the page's ⓘ, and by `?` (`reader/Shortcuts.tsx`, `KeysInfo.tsx`, `navigation.ts`, `shortcuts.ts`) | Tried only in Chrome; not on the story and explore pages, which have no list of points |
| Mark items, save each item and its description as markdown, later download all marked items | **Done 2026-10-13** (`750588b`, `c97618e`): a mark on each point and storyline, kept in the browser's local storage, and a bar to download or copy all the marked ones (grouped, or only the weekly or the daily) | Marks are per browser, not per analyst: moving them to the server needs a login (item 4) |
| Shortcuts to copy an item as markdown | **Done 2026-10-13** (`4190dd0`, `9309d4b`): a "copy as markdown" and a "download .md" under each point and storyline, in one format; `c` and `d` on the keyboard since 2026-10-15 | |
| News titles in a different color than the item title (example: "India deploys about 20,000 federal personnel amid Delhi protests") | **Done 2026-10-13** (`0254b84`): a news headline under a daily point is green | Whether the manager meant this headline or another one was not checked |

## 2. A CLI, or the endpoints to build one

- **Asked:** a CLI, or endpoints that a CLI can call.
- **Exists:** the reading API (`api/`, Express) with `/digests`, `/digests/:date`, `/weekly-digests` and `/weekly-digests/:date`. It is not published; compose runs it inside the server's network. `pnpm analyze:status` and the `make` targets are the only command-line tools today, and they run on the server.
- **Open:** whether the API gets a published address (needs a login first, see item 4) and a CLI over it (`sentinel digest 2026-10-12`, `sentinel marked`), or whether the CLI is only a thin client over the same endpoints. The marking and markdown asks in item 1 are the first things such a CLI would need endpoints for.

## 3. Item quality

| Ask | What exists | Open |
|---|---|---|
| Look for the original source | Reddit link posts already carry the link in the post (the manager's example, an r/netsec post, has it). News rows carry the article's own URL | A pass for items that don't have it: search with a web search API (Brave, Google or Exa were named) for the original. Needs: a choice of provider and key, where the found link is stored, and a rule for when the pass runs (only for items that reach the report, to keep the cost small) |
| Double check date | Items carry `published_at`; the report takes items published in its day; items published more than 7 days ago are skipped as stale. **Checked 2026-10-15** over the last 7 days, per source, how often the fetch time ended up as the date (`published_at = collected_at`): **ECNS** was wrong for every item (a feed with bare Beijing times, read as UTC: 8 hours late; fixed with `utcOffset` in `rss/config.ts`). Amar Ujala (1.3%), BBC Hindi (3.3%) and NDTV India have a few future-dated, scheduled posts: the fetch time is right for them. arXiv, RT, Wikipedia events and the first fetch of any feed look old by design (batches, feed history, a day's start). All other feeds: 0% | **GDELT and the server's clock** (found 2026-10-15, not fixed). 62 to 72% of GDELT's rows a day have the fetch time as their date. Every record of a GDELT file carries the file's own stamp (:00, :15, :30, :45), and a file is listed within seconds of its stamp, so the collector's clamp ("a date later than the fetch time becomes the fetch time") should almost never fire. But it fires for a whole cycle at a time: of 20 consecutive cycles on 2026-10-14/15, the 10 that started 0:15 to 4:51 after a :00/:15/:30/:45 mark stored the stamp, and the 10 that started 5:21 to 9:56 after it were all clamped. A cycle starts 15 min 30 s after the last, so the phase drifts 30 s a cycle and the switch at about 5 minutes is what a **server clock about 10 minutes behind real time** would do (the next stamp is already in the past for GDELT and still in the future for the server). A laptop clock agreed with Google's and GDELT's to 1 second the same day. **Not yet confirmed**: compare `date -u` on the server with `curl -sI https://www.google.com \| grep -i '^date:'` and look at `timedatectl` (see status.md item 10). Impact on GDELT is small (a clamped date is at most 15 minutes from the stamp); the clock matters more for everything else. Then a sample of the dates the manager saw as wrong. **2026-10-21, one found** ("Iran says Khamenei killed…", GDELT, 7 months old, dated by the crawl): the text service now takes the page's own date for GDELT rows, and stage 2 gets an `old_news` flag (in progress). **To visit later:** pages with no date a tag can give, to be dated by an LLM with web search (see [collect/news_text/README.md](../collect/news_text/README.md)) |
| Are Chinese sources and 4chan incorporated? Incorporate the long tail of items | 4chan: the collection is built (`collect/chan`, 2026-10-15: live tier and archive pass); the monitoring and the analysis are not. Chinese sources: built (4 feeds and GMW, 2026-10-14; Red Note is not)  (GMW and more Chinese military sites are `todo` and `planned` in [designs/sources.md](designs/sources.md); Red Note is on the roadmap). The long tail exists only as far as the 44 feeds and 1,146 subreddits reach | Answer the question first: **no, neither is incorporated.** Then decide the order: a Chinese military news scraper with translation, 4chan boards, and what "long tail" means (more subreddits, more feeds, smaller accounts). The decision on thresholds also matters here: the long tail is where a strict stage 1 would cut the most |

## 4. Hosting and ownership

| Ask | Open |
|---|---|
| Host it on a Sentinel subdomain, e.g. `monitor.sentinel-team.org` | A DNS record pointing at the droplet and HTTPS (the deploy guide lists the DNS record). **The login is built (2026-10-16, Google sign-in with Better Auth, not yet tried with a real Google client: see "Login" in the deploy guide and status.md)**, so the pages are protected; what it still needs is the Google OAuth client, which needs the subdomain, and the nginx headers. Who controls the `sentinel-team.org` DNS |
| Coordinate to shut down the past infra | List what runs elsewhere that this replaces (the old Go Twitter worker on Nuño's host, the old reddit tool and its database, the old twitter DB on the `defaultdb` cluster that other tools still use). Shutting down needs the data worth keeping to be moved first: the old reddit `post_snapshots` are not imported yet (a decision pending in status.md), and `defaultdb` also serves usul and dredge4us, so it can't just be dropped |
| Coordinate to post it on GitHub after a few weeks of usage | Before posting: rotate the database passwords (status.md item 9), scrub the git history of anything pasted in chat, check that no `.env` or key is committed, and write the root `README.md` for outsiders (status.md item 8). Who owns the GitHub organization and the license |

## Where to start

Suggested order, smallest first. This is a suggestion; the owner decides.

1. Answer the manager's question about Chinese sources and 4chan (the answer is "no, planned"), and ask for an example of a wrong date.
2. Copy an item as markdown, in one format. It is the base for saving and downloading marked items.
3. Title colors (small, on the frontend).
4. Marks and the download of marked items, with a decision on where marks live.
5. Original-source search pass.
6. Endpoints and the CLI.
7. Subdomain, login, shutdown of the old infrastructure, then GitHub. These need people outside the repo.
