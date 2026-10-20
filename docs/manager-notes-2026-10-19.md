# Manager's notes, week of 2026-10-19

The notes as they came (from Slack), then each ask on its own line. These are requests, not decisions: nothing here is designed yet. The earlier list, from 2026-10-12, is in [next-work.md](next-work.md).

## As pasted

> Iran says Khamenei killed in joint US-Israeli strikes. Very old item?
> Copy all would be great to also classify items by their threat
> Okay, the copy as markdown is copying way too much stuff. Maybe top 3 sources by quality/freshness
> Delete the Capability · severity 8 · 16 Oct · United States from the markdown
> Make some effort to search for original sources, e.g., if a tweet or a reddit post mentions a reuters thing, use brave or exa to search for the exact url. Look into the eye of sauron code for this
> In general the export format should be a bit more like the previous eye of sauron output, since that makes it much easier for me to later edit it
>
> Nuño Sempere, 10:37 AM, with an example (two lines of the export, then what the link should be):
>
> Tool and target: US law enforcement grapple with AI-enabled terrorism and anti-tech extremism (r/law, comment, 14 Oct 14:32 UTC)
> Tool and target: US law enforcement grapple with AI-enabled terrorism and anti-tech extremism (r/politics, comment, 14 Oct 14:15 UTC)
>
> should go to https://www.theguardian.com/technology/ng-interactive/2026/oct/14/ai-terror-plots-fbi-extremism
>
> (The pasted text also carried the Reddit comment pages' own text: "guardian's comment on 'Tool and target: …'", "Explore this conversation and more from the law community", and the Guardian article's standfirst, "From the FBI to local police departments, US authorities are increasingly warning of would-be terrorists using AI to plan attacks and anti-datacenter extremism".)

## The asks

| # | Ask | Related |
|---|---|---|
| 1 | **An item that looks very old.** "Iran says Khamenei killed in joint US-Israeli strikes. Very old item?" Check its date: is it old news shown as new, or a wrong `published_at`? | Dates: [next-work.md](next-work.md) item 3, "Double check date" |
| 2 | **Copy all, and classify the items by their threat.** | The copy and download of marked items (item 1 of next-work.md, done 2026-10-13) |
| 3 | **The markdown copy has too much.** Maybe only the top 3 sources, by quality and freshness. | Same copy as markdown |
| 4 | **Drop one line from the markdown:** the "Capability · severity 8 · 16 Oct · United States" line. | Same copy as markdown |
| 5 | **Search for original sources.** If a tweet or a Reddit post mentions a Reuters piece, find the exact URL with Brave or Exa. Look at the "eye of sauron" code for how. The example: two r/law and r/politics comments about a Guardian article should link to the Guardian article itself. | "Look for the original source", next-work.md item 3: a provider and key, where the found link is stored, when the pass runs |
| 6 | **The export format should look more like the old eye of sauron output**, so it is easier to edit later. The example lines have the form `Title (r/sub, kind, day time UTC)`. | Same copy as markdown |

## Open questions

- Ask 1: which item, and which date does the page show? An example of the wrong date is still what next-work.md asked for.
- Asks 2, 3, 4 and 6 all change the same thing, the markdown copy. They are likely one piece of work with one new format.
- Ask 5 needs the "eye of sauron" code, which is not in this repo: where is it?
