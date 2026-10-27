# Unwatched subreddits in "Possibly new"

**Built 2026-10-27 as local commits. Not deployed, never run on the real database, and the one number it needs (the threshold) is not chosen.**

The Reddit collector watches about 1,129 subreddits. Another 271,164 are `candidate` rows nothing polls (2026-10-26). The "Possibly new" flag only sees what the watched sources bring. This feature reads the **posts** of a few thousand of the others and lets the flag catch what they say that nothing we kept resembles.

## How it works

1. **Pick** (`pnpm collect:reddit:sample -- --top 3000`, `--apply` to do it): the candidates that are not NSFW and are English, most subscribed first, get the status `sampled`: tier 3, posts only, about one poll a day, the first polls spread over a day. Never comments (the watched ones alone give 4 million a week). A sampled subreddit comes after every watched one in the collector's order, so it takes only what the others leave: 3,000 of them are about 2 requests a minute.
2. **Set aside**: the enqueue rule skips their posts with the reason `unwatched`. No model reads them.
3. **Embed and score** (the `novelty` worker, `NOVELTY_UNWATCHED=on`): when no kept item waits, the raw title and body of those posts are embedded (at most 60,000 a day, about $0.5) and scored against the **kept items only**. Their vectors carry `pool = 'unwatched'` (the column of migration `0016`, shared with [chan-new.md](chan-new.md)) and are never the closest earlier item of anyone.
4. **Hand on the most novel few** (`NOVELTY_PROMOTE_BELOW`, `NOVELTY_PROMOTE_MAX_PER_BATCH`, 3 of every 100): a post under the threshold goes to stage 1 like any item. Its raw vector and score are then deleted. If stage 2 keeps it, the worker embeds its summary like any kept item and the flag is worked out from that, so it ranks like the others. The page needs no change: it shows a kept item rated 7 or more that nothing earlier resembles.

## Why the raw vector is thrown away

Kept items are embedded from the model's summary. A raw post is embedded from what a person wrote. Raw text sits farther from summaries than a summary does from another summary, so raw scores would look more novel than they are, and these posts would take the top 3% of the page. They are used once, to decide who goes to a model, and never to rank.

## Decisions

| | | Default |
|---|---|---|
| D1 | Which subreddits | The top 3,000 candidates by subscribers, English, not NSFW (the owner's, 2026-10-27) |
| D2 | What is read | Posts only |
| D3 | Who judges them | Nobody, until they are novel (a model sees about 3%) |
| D4 | Threshold | **Not chosen**: `NOVELTY_PROMOTE_BELOW` is empty, so nothing is handed on |

## Open

- **The threshold.** It has to come from real scores: embed a sample of recent raw posts and see how far they sit from the kept items, then set it so a few percent of random posts fall under it. This was not done on 2026-10-27 because the OpenRouter credit was empty (the embeddings need it). The script that does it is a few lines on top of `embedTexts`; the aim is the share under 0.30 to 0.50 for random posts against kept ones.
- **Most subscribed is mostly mainstream.** The top of the candidate list is `funny`, `askreddit`, `gaming`, `aww`, `music`, `movies`. They add posts, little that a security or world-affairs reader wants, and each one has to be embedded. A band (`--min-subscribers 5000 --max-subscribers 2000000`) takes mid-sized topical communities instead. Look at `pnpm collect:reddit:sample` without `--apply` before choosing.
- English is the subreddit's language in the table; the worker still tests the text, and only English posts are scored.
- No new tables: the embeddings use `item_embeddings` (migration `0016` adds `pool`) and the scores `item_novelty`.

## Rollout

1. `pnpm db:migrate` (0016: a new status value and one column), then deploy `analyze` and `collect`.
2. Look at the list: `pnpm collect:reddit:sample -- --top 3000`. Then `--apply`.
3. A day later: `NOVELTY_UNWATCHED=on`, recreate `novelty`. Look at the scores of the unwatched rows; choose `NOVELTY_PROMOTE_BELOW`; set it.
4. Off: remove `NOVELTY_UNWATCHED` (what is stored stays); to stop reading a subreddit, set its status back to `candidate`.
