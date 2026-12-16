# alignment

Collects what OpenAI and Anthropic publish about alignment, from the five pages that list it:

| Page | `origin` |
|---|---|
| [OpenAI misalignment reports](https://openai.com/safety-alignment/misalignment-reports/) | `openai-alignment` |
| [OpenAI alignment posts](https://openai.com/safety-alignment/) | `openai-alignment` |
| [Anthropic misalignment reports](https://alignment.anthropic.com/reports/) | `anthropic-alignment` |
| [Anthropic alignment posts](https://alignment.anthropic.com/) | `anthropic-alignment` |
| [Anthropic system cards](https://www.anthropic.com/system-cards) | `anthropic-alignment` |

Every 3 hours it reads the five pages and stores the posts of the last 14 days in `news_articles`; the article text service then fetches each post's text. Reports have the tag `misalignment-report`, system cards `system-card`, the other posts `research`. Run it with `pnpm collect:alignment`.

## Things to know

- **OpenAI's list is read from the data in the page, not from its HTML.** The HTML has only the first 20 reports, sorted by the date of the incident, so a new report about an old incident can be missing from it.
- **`openai.com/index/…` posts are skipped:** OpenAI's news feed, in `rss/`, has them.
- **Anthropic's articles and system cards are listed by month, with no day.** `published_at` is the time the collector first saw the post, or the end of its month if that is over.
- **Anthropic's system cards are PDFs,** which the article text service cannot read: the row has the title and one sentence that we write, and is stored as `kept`. OpenAI's are pages with a feed, in `rss/`.
- **A page with no posts is an error,** not a quiet day, and the log says so.
- **Edits are not new posts.** A report that is updated later does not change in the database.
