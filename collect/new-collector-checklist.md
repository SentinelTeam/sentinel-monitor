# Checklist: adding a collector

A working checklist for adding a source. Go through it in order. It is meant to be corrected as we learn from building the first few; once it settles, the useful parts move into [README.md](README.md).

## A. Decide before writing code

- [ ] **Does this source need different code, or only a different URL?** A different URL only (another RSS feed) is a line in a config list. Different code (a new API, a zip file, scraping) is a new folder.
- [ ] **A folder is not automatically a service.** Today each collector is its own compose service, with its own database pool of up to 5 connections. Many folders as many containers adds up, so decide separately whether the collector runs as its own service or inside another one.
- [ ] **Which table?** `news_articles` for anything article-like. A new table means a schema change, a migration, a new foreign key column and CHECK on `analyzable_items`, and the code in `analyze/` and `api/` that handles each kind of item (see "Changing the schema" in [../store/README.md](../store/README.md)).
- [ ] **What identifies an item?** The source's own stable id if it has one, or a hash of the clean URL. Choose the `origin` name for `news_articles`.
- [ ] **Which field is `published_at`?** In UTC. What happens when it is missing or in the future?
- [ ] **How much text do we get:** a snippet, the full article, or nothing? Where does it go in `body`?
- [ ] **Do we need to filter?** If yes, why? GDELT is the only exception so far, and it has a written reason.
- [ ] **Volume and rhythm:** how many items per run, how often to poll, and what the source's limits and terms are.

## B. Build it, by hand

- [ ] **Look at the source first.** Save one real response to a file. Everything else is tested against it.
- [ ] **Write the fetch:** it returns the raw data and throws on failure.
- [ ] **Write the transform:** raw item to row. Write a test against the saved response.
- [ ] **Write the store step,** or reuse `news/_shared/save.ts` if it fits.
- [ ] **Write the loop:** own timer, finish the run in progress on SIGTERM, close the database connection.
- [ ] **Run it once** against a scratch database. Look at the rows. Run it again and check that nothing is duplicated.

## C. Wire it in

- [ ] A compose service, if it needs one, and a row in the services table of [../deploy/README.md](../deploy/README.md).
- [ ] Any new keys in `.env.example`.
- [ ] A row in the table in [README.md](README.md), and the status in [../docs/designs/sources.md](../docs/designs/sources.md).
- [ ] On the server: check the logs, and after a couple of cycles run `SELECT max(collected_at) FROM news_articles WHERE origin = '<origin>'`.

## Open questions

- Should every RSS source stay in one `rss/` collector, or become its own folder? (See the first item in A.)
